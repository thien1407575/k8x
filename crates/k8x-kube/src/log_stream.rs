//! Pod log lines for the UI logs viewer (CS-15, Zone B).
//!
//! CS-04's [`crate::logs::stream_logs`] hands lines to a **synchronous**
//! callback (CLI stdout). The UI path needs an **async** sink so the IPC pump
//! can apply credit backpressure (ipc-contract §7.2): [`stream_log_lines`]
//! awaits a bounded `mpsc::Sender` per line, so a full queue stalls the HTTP
//! read (TCP backpressure to the apiserver) instead of buffering.
//!
//! Contract (openspec/changes/cs-15-logs-viewer/design.md §Rust — frozen):
//! - names validated exactly like CS-04 (DNS-1123; [`check_log_request`])
//!   BEFORE any request is built (M1: no path/query injection);
//! - lines decoded lossily, `\n`/`\r\n` stripped, physical lines longer than
//!   `max_line_bytes` delivered as consecutive chunks, every non-final chunk
//!   suffixed ` …[truncated]` — nothing silently dropped (CS-04 B17/M2);
//! - `req.timestamps == true` → the apiserver's leading RFC 3339 token of each
//!   physical line's FIRST chunk moves into [`LogLine::ts`]
//!   ([`split_timestamp`]); continuation chunks have `ts: None`;
//! - errors mapped like CS-04 (`404` actionable, `pods/log` RBAC hint, fixed
//!   `--previous` reason, never a response body / `status.message`);
//! - receiver dropped → returns `Ok(())` promptly (the session was stopped);
//! - log content is untrusted DATA: never logged, never in errors.
//!
//! [`pod_containers`] lists a pod's containers for the viewer's picker
//! (`GET pod`, bounded by `timeout`); names that are not DNS-1123 labels are
//! dropped (untrusted), at most [`MAX_CONTAINERS`] entries.

use std::time::Duration;

use k8s_openapi::api::core::v1::Pod;
use k8x_core::K8xError;
use serde::Serialize;
use tokio::sync::mpsc;

use crate::client::ClusterConnection;
use crate::logs::LogRequest;

/// Per-chunk content cap on the IPC path (bytes). CS-04's CLI keeps 1 MiB;
/// the UI gets smaller chunks so one line can never dominate the credit
/// window or the UI ring.
pub const IPC_MAX_LINE_BYTES: usize = 16 * 1024;

/// Max containers returned by [`pod_containers`] (untrusted list size).
pub const MAX_CONTAINERS: usize = 64;

/// Default bound for [`pod_containers`] (`GET pod`).
pub const CONTAINERS_TIMEOUT: Duration = Duration::from_secs(10);

/// kubectl's default-container annotation (`kubectl logs` without `-c`).
pub const DEFAULT_CONTAINER_ANNOTATION: &str = "kubectl.kubernetes.io/default-container";

/// One delivered log line (or chunk of an over-cap line). Wire type.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LogLine {
    /// Apiserver RFC 3339 timestamp (only with `timestamps = true`, only on
    /// the first chunk of a physical line); `None` otherwise.
    pub ts: Option<String>,
    /// Line content, lossily decoded, terminator stripped. Untrusted.
    pub text: String,
}

impl LogLine {
    /// Bytes this line counts against the credit window:
    /// `ts.len() + text.len()` (UTF-8 bytes).
    #[must_use]
    pub fn wire_bytes(&self) -> usize {
        // STUB (cs-15 [red]).
        0
    }
}

/// Split the apiserver timestamp prefix (`<RFC3339> <text>`) off a line.
///
/// Recognised only when the token before the FIRST space is 20..=35 bytes,
/// starts with 4 ASCII digits and `-`, contains `T`, and consists only of
/// `[0-9TZ:.+-]`. Then returns `(Some(token), rest_after_that_space)`;
/// otherwise `(None, line)` unchanged.
#[must_use]
pub fn split_timestamp(line: &str) -> (Option<&str>, &str) {
    // STUB (cs-15 [red]).
    (Some(""), line)
}

/// Validate a log request's names (CS-04 rules, DNS-1123) without touching
/// the network — for IPC boundaries.
///
/// # Errors
/// [`K8xError::Config`] naming the offending field (`pod`, `namespace`,
/// `container`).
pub fn check_log_request(req: &LogRequest) -> Result<(), K8xError> {
    // STUB (cs-15 [red]): delegate to the CS-04 validator.
    let _ = req;
    Ok(())
}

/// Stream log lines into `tx` (awaiting each send — backpressure).
///
/// `Ok(())` on EOF (non-follow end, container terminated) or when the
/// receiver is dropped.
///
/// # Errors
/// Invalid names ([`K8xError::Config`], before any request); startup API
/// errors mapped like CS-04; mid-stream transport failure →
/// `K8xError::K8s { reason: "log stream interrupted: …" }`.
pub async fn stream_log_lines(
    conn: &ClusterConnection,
    req: &LogRequest,
    max_line_bytes: usize,
    tx: mpsc::Sender<LogLine>,
) -> Result<(), K8xError> {
    // STUB (cs-15 [red]).
    let _ = (conn, req, max_line_bytes, tx);
    Err(K8xError::IpcValidation(
        "stream_log_lines: not implemented (cs-15 stub)".to_owned(),
    ))
}

/// Container kind in the picker. Wire: `"main" | "init" | "ephemeral"`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ContainerKind {
    Main,
    Init,
    Ephemeral,
}

/// One container of a pod (names only + restart count — no image, env, args).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerInfo {
    pub name: String,
    pub kind: ContainerKind,
    /// From the matching container status; `0` when absent (negative → 0).
    pub restart_count: u32,
}

/// Picker data for one pod.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodContainers {
    /// Order: main (spec order), then init, then ephemeral. ≤ [`MAX_CONTAINERS`].
    pub containers: Vec<ContainerInfo>,
    /// [`DEFAULT_CONTAINER_ANNOTATION`] when it names a listed container,
    /// else the first `main` container, else `None`.
    pub default_container: Option<String>,
}

/// Pure extraction of [`PodContainers`] from a pod object (untrusted).
#[must_use]
pub fn containers_of(pod: &Pod) -> PodContainers {
    // STUB (cs-15 [red]).
    let _ = pod;
    PodContainers {
        containers: Vec::new(),
        default_container: None,
    }
}

/// `GET` the pod and return its containers, bounded by `timeout`.
///
/// # Errors
/// Invalid names → [`K8xError::Config`] (before any request); elapsed →
/// `K8xError::K8s { code: Unknown, reason: "timeout", hint }`; API errors via
/// `error::map_kube_error(err, "get", "pods", Some(namespace))` (no body).
pub async fn pod_containers(
    conn: &ClusterConnection,
    namespace: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodContainers, K8xError> {
    // STUB (cs-15 [red]).
    let _ = (conn, namespace, pod, timeout);
    Err(K8xError::IpcValidation(
        "pod_containers: not implemented (cs-15 stub)".to_owned(),
    ))
}
