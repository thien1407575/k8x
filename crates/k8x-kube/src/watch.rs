//! Watch streams — pods (CS-03, Zone B).
//!
//! Built on `kube::runtime::watcher` (ADR-003): relist on 410 Gone, reconnect
//! and backoff+jitter are the library's job — this module MUST NOT grow a
//! hand-rolled watch loop. It only maps `watcher::Event`s to the frozen
//! [`ResourceEvent`] wire shape (CS-06 `watch.batch` consumes it) and applies
//! backpressure through a caller-provided bounded channel.
//!
//! Security (threat model in the change design): events carry metadata only
//! (name/namespace/resourceVersion) — never labels, annotations, spec or
//! status fields; nothing is logged here.
//!
//! NOTE (deviation recorded in CS-03 evidence): kube-runtime 5.0.0 emits
//! `Init` / `InitApply(obj)` / `InitDone` for the initial sync (objects
//! arrive via `InitApply`) and has **no** `Update` variant — `Apply` covers
//! "added or modified". Mapping therefore is: `Apply`/`InitApply` →
//! [`ResourceEventKind::Applied`], `Delete` → `Deleted`, `Init`/`InitDone`
//! ignored. [`ResourceEventKind::Modified`] stays in the frozen wire enum
//! for CS-06 compatibility.

use futures::StreamExt;
use k8s_openapi::api::core::v1::Pod;
use kube::api::Api;
use kube::runtime::{WatchStreamExt, watcher};
use serde::Serialize;

use k8x_core::K8xError;

use crate::client::ClusterConnection;
use crate::error::map_kube_error;
use crate::resources::ListRequest;

/// What happened to the object (wire format: lowercase — CS-06 `watch.batch`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum ResourceEventKind {
    /// Object created, resynced (init/relist) or modified — kube-runtime 5
    /// reports all of these as `watcher::Event::Apply`/`InitApply`.
    Applied,
    /// Object modified (frozen wire variant — not produced by kube-runtime 5's
    /// watcher, which folds modifications into `Apply`; kept for CS-06).
    Modified,
    /// Object deleted.
    Deleted,
}

/// Metadata-only watch event (frozen interface, CS-03 design.md).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourceEvent {
    pub kind: ResourceEventKind,
    pub name: String,
    pub namespace: String,
    pub resource_version: String,
}

/// Map one `watcher::Event<Pod>` to the wire event; `None` = ignore
/// (`Init`/`InitDone` markers carry no object).
///
/// Metadata only (name/namespace/resourceVersion) — labels, annotations, spec
/// and status are dropped here, never reaching CLI/UI (threat model).
pub(crate) fn map_watch_event(ev: &watcher::Event<Pod>) -> Option<ResourceEvent> {
    let (kind, pod) = match ev {
        // kube-runtime 5 folds created+modified into `Apply`; init-sync objects
        // arrive as `InitApply` — both surface as `Applied` (design.md).
        watcher::Event::Apply(pod) | watcher::Event::InitApply(pod) => (ResourceEventKind::Applied, pod),
        watcher::Event::Delete(pod) => (ResourceEventKind::Deleted, pod),
        watcher::Event::Init | watcher::Event::InitDone => return None,
    };
    let meta = &pod.metadata;
    Some(ResourceEvent {
        kind,
        name: meta.name.clone().unwrap_or_else(|| "<unnamed>".to_owned()),
        namespace: meta.namespace.clone().unwrap_or_default(),
        resource_version: meta.resource_version.clone().unwrap_or_default(),
    })
}

/// Classify a watcher error (design.md + security review CS-03 M2).
///
/// Fatal (map via CS-02 `map_kube_error`, stop the watch):
/// - API 401/403 (RBAC/auth) and 400/404/422 (bad selector, missing
///   resource/namespace, invalid request) — retrying can never succeed and
///   would leave `--watch` hanging silently;
/// - `kube::Error::Auth` (expired token / failing exec plugin) — retrying would
///   re-spawn the exec plugin forever.
///
/// Everything else (410 Gone, 429, 5xx, network) is transient: kube-runtime
/// relists/reconnects and `default_backoff()` spaces the retries.
pub(crate) fn fatal_watch_error(err: &watcher::Error, ns: Option<&str>) -> Option<K8xError> {
    match err {
        watcher::Error::InitialListFailed(e)
        | watcher::Error::WatchStartFailed(e)
        | watcher::Error::WatchFailed(e)
            if is_unrecoverable(e) =>
        {
            Some(map_kube_error(e, "watch", "pods", ns))
        }
        watcher::Error::WatchError(status) if is_fatal_status(status.code) => Some(map_kube_error(
            &kube::Error::Api(status.clone()),
            "watch",
            "pods",
            ns,
        )),
        _ => None,
    }
}

fn is_fatal_status(code: u16) -> bool {
    matches!(code, 400 | 401 | 403 | 404 | 422)
}

fn is_unrecoverable(err: &kube::Error) -> bool {
    match err {
        kube::Error::Api(status) => is_fatal_status(status.code),
        kube::Error::Auth(_) => true,
        _ => false,
    }
}

/// Watch pods until cancelled (receiver dropped / Ctrl+C) or an unrecoverable
/// error (401/403) surfaces.
///
/// - initial sync: the watcher emits `Applied` for every existing pod
///   (`InitApply`), then streams live changes; relists after 410 Gone re-emit
///   `Applied` for the full set (kube-runtime semantics, kept as-is);
/// - `out` is bounded (caller-created, capacity ≥ 256): `send().await` gives
///   natural backpressure — events flood the channel, never our heap;
/// - receiver dropped → returns `Ok(())` promptly (no task leak);
/// - transient watcher errors are retried by kube-runtime (default backoff);
///   permission errors (401/403) are mapped via CS-02 `map_kube_error`.
///
/// # Errors
/// [`K8xError`] with actionable hint when the API server refuses the watch
/// (RBAC/auth) — see `crate::error::map_kube_error`.
pub async fn watch_pods(
    conn: &ClusterConnection,
    req: &ListRequest,
    out: tokio::sync::mpsc::Sender<ResourceEvent>,
) -> Result<(), K8xError> {
    let client = conn.client().clone(); // Client is a cheap Arc clone
    let effective_ns: Option<String> = if req.all_namespaces {
        None
    } else {
        Some(
            req.namespace
                .clone()
                .unwrap_or_else(|| conn.default_namespace().to_owned()),
        )
    };

    let pods: Api<Pod> = match &effective_ns {
        Some(ns) => Api::namespaced(client, ns),
        None => Api::all(client),
    };

    // Selectors pushed down to the apiserver (no client-side filtering).
    // Relist-on-410/reconnect/backoff live inside kube_runtime — never
    // hand-roll a watch loop here (ADR-003).
    let cfg = watcher::Config {
        label_selector: req.label_selector.clone(),
        field_selector: req.field_selector.clone(),
        ..Default::default()
    };
    let mut stream = Box::pin(watcher(pods, cfg).default_backoff());

    loop {
        tokio::select! {
            // Receiver gone → stop cleanly and promptly, even mid-quiet
            // (DoD: no task leak); `out` is dropped on return.
            () = out.closed() => return Ok(()),
            item = stream.next() => match item {
                // Stream ended (watcher never ends by itself; defensive).
                None => return Ok(()),
                Some(Ok(ev)) => {
                    if let Some(mapped) = map_watch_event(&ev) {
                        // Bounded channel + send().await = backpressure;
                        // Err → receiver dropped between polls → clean stop.
                        if out.send(mapped).await.is_err() {
                            return Ok(());
                        }
                    }
                }
                Some(Err(err)) => {
                    if let Some(fatal) = fatal_watch_error(&err, effective_ns.as_deref()) {
                        return Err(fatal);
                    }
                    // Transient: default_backoff() delays the retry — keep going.
                }
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// CS-02 pod fixture shape + `resourceVersion` (always present on watch
    /// events from a real apiserver).
    fn pod_fixture() -> Pod {
        serde_json::from_value(json!({
            "metadata": {
                "name": "checkout-api-6b8d7f5c9-q8f2j",
                "namespace": "checkout",
                "resourceVersion": "987654",
                "creationTimestamp": "2026-11-10T11:00:00Z"
            },
            "spec": {
                "nodeName": "node-eu-1a-1",
                "containers": [{ "name": "api", "image": "acme/checkout:2.14.1" }]
            },
            "status": {
                "phase": "Running",
                "podIP": "10.244.3.18",
                "containerStatuses": [{
                    "name": "api", "ready": true, "restartCount": 0,
                    "state": { "running": { "startedAt": "2026-11-10T11:00:30Z" } }
                }]
            }
        }))
        .expect("valid Pod JSON fixture")
    }

    fn expected(kind: ResourceEventKind) -> ResourceEvent {
        ResourceEvent {
            kind,
            name: "checkout-api-6b8d7f5c9-q8f2j".to_owned(),
            namespace: "checkout".to_owned(),
            resource_version: "987654".to_owned(),
        }
    }

    #[test]
    fn apply_maps_to_applied_with_metadata_only() {
        let ev = map_watch_event(&watcher::Event::Apply(pod_fixture()));
        assert_eq!(ev, Some(expected(ResourceEventKind::Applied)));
    }

    #[test]
    fn init_sync_objects_also_map_to_applied() {
        // kube-runtime 5: initial-sync objects arrive as `InitApply`.
        let ev = map_watch_event(&watcher::Event::InitApply(pod_fixture()));
        assert_eq!(ev, Some(expected(ResourceEventKind::Applied)));
    }

    #[test]
    fn delete_maps_to_deleted() {
        let ev = map_watch_event(&watcher::Event::Delete(pod_fixture()));
        assert_eq!(ev, Some(expected(ResourceEventKind::Deleted)));
    }

    #[test]
    fn init_markers_are_ignored() {
        assert_eq!(map_watch_event(&watcher::Event::Init), None);
        assert_eq!(map_watch_event(&watcher::Event::InitDone), None);
    }

    fn api_status(code: u16, reason: &str) -> kube::core::Status {
        kube::core::Status {
            status: None,
            code,
            message: "SECRET-BODY-MARKER-CS03 must not leak".into(),
            metadata: None,
            reason: reason.into(),
            details: None,
        }
    }

    #[test]
    fn permission_errors_are_fatal_mapped_and_body_safe() {
        // 401/403 → unrecoverable → K8xError via CS-02 mapping (design.md).
        let forbidden =
            watcher::Error::InitialListFailed(kube::Error::Api(Box::new(api_status(403, "Forbidden"))));
        let e = fatal_watch_error(&forbidden, Some("checkout")).expect("403 is fatal");
        let msg = e.to_string();
        assert!(msg.contains("RBAC") && msg.contains("watch") && msg.contains("pods"));
        assert!(msg.contains("checkout"));
        assert!(
            !msg.contains("SECRET-BODY-MARKER-CS03"),
            "status.message must not leak: {msg}"
        );

        // Apiserver-side watch error status is classified the same way.
        let watch_err = watcher::Error::WatchError(Box::new(api_status(401, "Unauthorized")));
        assert!(fatal_watch_error(&watch_err, None).is_some());
    }

    #[test]
    fn unrecoverable_request_errors_are_fatal() {
        // Security review M2: bad selector (400), missing ns (404), invalid
        // request (422) can never succeed — stop instead of retrying silently.
        for code in [400u16, 404, 422] {
            let e = watcher::Error::InitialListFailed(kube::Error::Api(Box::new(api_status(code, "x"))));
            assert!(
                fatal_watch_error(&e, Some("checkout")).is_some(),
                "{code} must be fatal"
            );
            let w = watcher::Error::WatchError(Box::new(api_status(code, "x")));
            assert!(
                fatal_watch_error(&w, None).is_some(),
                "{code} watch-error must be fatal"
            );
        }
        let throttled =
            watcher::Error::WatchStartFailed(kube::Error::Api(Box::new(api_status(429, "TooManyRequests"))));
        assert!(
            fatal_watch_error(&throttled, None).is_none(),
            "429 stays transient"
        );
    }

    #[test]
    fn transient_errors_are_not_fatal() {
        // Everything else is transient → watcher retries (default_backoff).
        let gone = watcher::Error::WatchError(Box::new(api_status(410, "Gone")));
        assert!(fatal_watch_error(&gone, None).is_none());
        let server =
            watcher::Error::WatchFailed(kube::Error::Api(Box::new(api_status(500, "InternalError"))));
        assert!(fatal_watch_error(&server, None).is_none());
        assert!(fatal_watch_error(&watcher::Error::NoResourceVersion, None).is_none());
    }

    #[test]
    fn wire_format_camel_case_with_lowercase_kind() {
        // Frozen serde contract for CS-06 `watch.batch`.
        let ev = ResourceEvent {
            kind: ResourceEventKind::Modified,
            name: "n".to_owned(),
            namespace: "ns".to_owned(),
            resource_version: "1".to_owned(),
        };
        let json = serde_json::to_value(&ev).expect("serializable");
        assert_eq!(json["kind"], "modified");
        assert_eq!(json["resourceVersion"], "1");
        assert_eq!(json["name"], "n");
        assert_eq!(json["namespace"], "ns");
    }
}
