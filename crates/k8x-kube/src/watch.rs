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

use k8s_openapi::api::core::v1::Pod;
use kube::runtime::watcher;
use serde::Serialize;

use k8x_core::{K8sErrorCode, K8xError};

use crate::client::ClusterConnection;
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
pub(crate) fn map_watch_event(ev: &watcher::Event<Pod>) -> Option<ResourceEvent> {
    // STUB (CS-03 red phase) — real mapping lands in the green commit.
    let _ = ev;
    None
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
    // STUB (CS-03 red phase) — the green commit wires kube::runtime::watcher.
    let _ = (conn, req, out);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "watch_pods is not implemented yet (CS-03 red stub)".to_owned(),
        hint: "the CS-03 green commit implements the kube-runtime watcher pipeline".to_owned(),
    })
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
