//! Pod log streaming (CS-04, Zone B).
//!
//! Built on `Api::<Pod>::log_stream` (kube-client): the apiserver does the
//! tailing/following — this module only splits lines and maps errors to the
//! shared taxonomy with actionable hints (D7, design.md error table).
//!
//! Security (threat model in the change design):
//! - log content is **untrusted data**: it goes to the caller's `on_line`
//!   sink only (CLI stdout, like kubectl) — never into `tracing`/audit;
//! - error messages never echo response bodies. Sole documented exception
//!   (design.md): the `--previous` 400 case keeps the kube error text — the
//!   apiserver message there is fixed container-restart wording, no object
//!   content — truncated to 160 chars;
//! - backpressure: `on_line` is synchronous, so a slow consumer stalls the
//!   stream naturally — no internal buffering (design.md hard limit: never
//!   buffer more than 10_000 unconsumed lines; we buffer none).

use futures::{AsyncBufReadExt, StreamExt};
use k8s_openapi::api::core::v1::Pod;
use kube::api::{Api, LogParams};

use k8x_core::{K8sErrorCode, K8xError};

use crate::client::ClusterConnection;
use crate::error::map_kube_error;

/// What to stream (frozen interface, CS-04 design.md).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LogRequest {
    pub namespace: String,
    pub pod: String,
    /// `None` + multi-container pod → actionable error listing container names.
    pub container: Option<String>,
    /// `None` = all lines.
    pub tail: Option<u32>,
    pub follow: bool,
    pub previous: bool,
    pub since_secs: Option<i64>,
    pub timestamps: bool,
}

/// Pure mapping [`LogRequest`] → [`LogParams`] (unit-testable, design.md).
///
/// `tail: None` maps to `tail_lines: None` (all lines) — never `0`.
#[must_use]
pub fn log_params(req: &LogRequest) -> LogParams {
    LogParams {
        container: req.container.clone(),
        follow: req.follow,
        previous: req.previous,
        since_seconds: req.since_secs,
        tail_lines: req.tail.map(i64::from),
        timestamps: req.timestamps,
        // limit_bytes/pretty/since_time: not part of the frozen request.
        ..LogParams::default()
    }
}

/// Stream logs line by line; calls `on_line` for every line (newline stripped).
///
/// `follow=false`: runs until the stream ends, then returns `Ok(())`.
/// `follow=true`: runs until the caller cancels (drop the future, e.g. from
/// `tokio::select!` with `ctrl_c` in the CLI) or the stream errors.
///
/// # Errors
/// [`K8xError`] with an actionable hint (design.md error table):
/// 404 unknown pod, 400 multi-container without `-c`, 401/403 RBAC,
/// 400 `--previous` without a restarted container.
pub async fn stream_logs<F>(
    conn: &ClusterConnection,
    req: &LogRequest,
    mut on_line: F,
) -> Result<(), K8xError>
where
    F: FnMut(&str),
{
    let pods: Api<Pod> = Api::namespaced(conn.client().clone(), &req.namespace);
    let params = log_params(req);
    // Startup errors (404 pod, 400 multi-container/--previous, 401/403 RBAC)
    // surface here, before any byte is streamed.
    let reader = pods
        .log_stream(&req.pod, &params)
        .await
        .map_err(|e| map_log_error(&e, req))?;

    // `lines()` strips the trailing \n (and \r\n); on_line is synchronous →
    // a slow consumer stalls the stream (natural backpressure, no buffer).
    let mut lines = reader.lines();
    while let Some(line) = lines.next().await {
        match line {
            Ok(line) => on_line(&line),
            Err(e) => {
                // Mid-stream transport failure (follow mode: apiserver closed
                // the connection, network blip). io::Error display only —
                // never log content.
                return Err(K8xError::K8s {
                    code: K8sErrorCode::Unknown,
                    reason: format!("log stream interrupted: {e}"),
                    hint: "connection dropped mid-stream — re-run `k8x logs` (add -f to keep following)"
                        .to_owned(),
                });
            }
        }
    }
    Ok(())
}

/// Map a kube log error to the actionable taxonomy (design.md error table).
///
/// `status.message` is only ever *classified*, never echoed — with one
/// documented exception: the `--previous` 400 case keeps the kube error text
/// (fixed apiserver wording about container restart state), truncated.
fn map_log_error(err: &kube::Error, req: &LogRequest) -> K8xError {
    if let kube::Error::Api(status) = err {
        let msg: &str = &status.message;
        match status.code {
            404 => {
                return K8xError::K8s {
                    code: K8sErrorCode::NotFound,
                    reason: "NotFound".to_owned(),
                    hint: format!(
                        "pod \"{}\" not found in ns \"{}\" — check name/namespace (k8x get pods -n {})",
                        req.pod, req.namespace, req.namespace
                    ),
                };
            }
            401 | 403 => {
                return K8xError::K8s {
                    code: K8sErrorCode::from_u16(status.code),
                    reason: if status.reason.is_empty() {
                        format!("http {}", status.code)
                    } else {
                        status.reason.clone()
                    },
                    hint: format!(
                        "missing pods/log in ns \"{}\" — ask admin for RBAC",
                        req.namespace
                    ),
                };
            }
            400 => {
                if let Some(names) = parse_container_choices(msg) {
                    return K8xError::K8s {
                        code: K8sErrorCode::Unknown,
                        reason: "http 400".to_owned(),
                        hint: format!(
                            "pod \"{}\" has {} containers ({}) — re-run with -c <name>",
                            req.pod,
                            names.len(),
                            names.join(", ")
                        ),
                    };
                }
                if msg.contains("previous terminated container") {
                    let kept: String = msg.chars().take(160).collect();
                    return K8xError::K8s {
                        code: K8sErrorCode::Unknown,
                        reason: kept,
                        hint: "--previous requires a restarted container — check RESTARTS in `k8x get pods`"
                            .to_owned(),
                    };
                }
            }
            _ => {}
        }
    }
    map_kube_error(err, "logs", "pods/log", Some(&req.namespace))
}

/// Extract container names from the apiserver 400 message
/// `... choose one of: [api sidecar] ...` — names only (design.md: never the
/// rest of the message).
fn parse_container_choices(msg: &str) -> Option<Vec<String>> {
    const MARKER: &str = "choose one of: [";
    let start = msg.find(MARKER)? + MARKER.len();
    let rest = &msg[start..];
    let end = rest.find(']')?;
    let names: Vec<String> = rest[..end].split_whitespace().map(str::to_owned).collect();
    if names.is_empty() { None } else { Some(names) }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn full_req() -> LogRequest {
        LogRequest {
            namespace: "checkout".to_owned(),
            pod: "api-6b8d7f5c9-q8f2j".to_owned(),
            container: Some("api".to_owned()),
            tail: Some(50),
            follow: true,
            previous: true,
            since_secs: Some(600),
            timestamps: true,
        }
    }

    #[test]
    fn log_params_mapping() {
        let p = log_params(&full_req());
        assert_eq!(p.container.as_deref(), Some("api"));
        assert_eq!(p.tail_lines, Some(50));
        assert!(p.follow);
        assert!(p.previous);
        assert_eq!(p.since_seconds, Some(600));
        assert!(p.timestamps);
    }

    #[test]
    fn log_params_default() {
        let p = log_params(&LogRequest {
            namespace: "default".to_owned(),
            pod: "solo".to_owned(),
            ..Default::default()
        });
        assert_eq!(p.tail_lines, None, "tail None must stay None (all), not 0");
        assert!(!p.follow);
        assert!(!p.previous);
        assert!(!p.timestamps);
        assert_eq!(p.since_seconds, None);
        assert_eq!(p.container, None);
    }

    fn api_err(code: u16, reason: &str, message: &str) -> kube::Error {
        kube::Error::Api(Box::new(kube::core::Status {
            status: None,
            code,
            message: message.to_owned(),
            metadata: None,
            reason: reason.to_owned(),
            details: None,
        }))
    }

    const MARKER: &str = "SECRET-BODY-MARKER-CS04";

    fn req_for_err() -> LogRequest {
        LogRequest {
            namespace: "checkout".to_owned(),
            pod: "api-123".to_owned(),
            ..Default::default()
        }
    }

    #[test]
    fn not_found_error_is_actionable() {
        let e = map_log_error(&api_err(404, "NotFound", MARKER), &req_for_err());
        let msg = e.to_string();
        assert!(msg.contains("api-123"), "names the pod: {msg}");
        assert!(msg.contains("checkout"), "names the namespace: {msg}");
        assert!(msg.to_lowercase().contains("not found"), "{msg}");
        assert!(msg.contains("k8x get pods -n checkout"), "next step: {msg}");
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
    }

    #[test]
    fn multi_container_error_lists_names_and_dash_c() {
        let err = api_err(
            400,
            "BadRequest",
            &format!(
                "a container name must be specified for pod api-123, choose one of: [api sidecar] {MARKER}"
            ),
        );
        let e = map_log_error(&err, &req_for_err());
        let msg = e.to_string();
        assert!(msg.contains("2 containers"), "counts containers: {msg}");
        assert!(msg.contains("api, sidecar"), "lists container names only: {msg}");
        assert!(msg.contains("-c"), "tells the user to re-run with -c: {msg}");
        assert!(!msg.contains(MARKER), "rest of the body must not leak: {msg}");
    }

    #[test]
    fn forbidden_mentions_pods_log_rbac() {
        let e = map_log_error(&api_err(403, "Forbidden", MARKER), &req_for_err());
        let msg = e.to_string();
        assert!(msg.contains("403"), "{msg}");
        assert!(msg.contains("pods/log"), "names the missing permission: {msg}");
        assert!(msg.contains("checkout"), "names the namespace: {msg}");
        assert!(msg.contains("RBAC"), "{msg}");
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
    }

    #[test]
    fn previous_error_adds_restarted_container_hint() {
        let err = api_err(
            400,
            "BadRequest",
            "previous terminated container not found for container api",
        );
        let e = map_log_error(
            &err,
            &LogRequest {
                previous: true,
                ..req_for_err()
            },
        );
        let msg = e.to_string();
        assert!(
            msg.contains("--previous requires a restarted container"),
            "design.md hint: {msg}"
        );
        assert!(
            msg.contains("previous terminated container not found"),
            "keeps the kube error text (design.md): {msg}"
        );
    }

    #[test]
    fn other_api_errors_fall_back_to_cs02_mapping() {
        let e = map_log_error(&api_err(500, "InternalError", MARKER), &req_for_err());
        let msg = e.to_string();
        assert!(!msg.contains(MARKER), "body must not leak: {msg}");
        match e {
            K8xError::K8s { code, hint, .. } => {
                assert_eq!(code, K8sErrorCode::ServerError);
                assert!(!hint.is_empty(), "hint must never be empty (D7)");
            }
            other => panic!("expected K8s error, got {other:?}"),
        }
    }
}
