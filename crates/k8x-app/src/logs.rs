//! Logs viewer IPC: wire types, boundary validation, commands (CS-15, Zone B).
//!
//! Wire contract (ipc-contract §6.3/§7.2/§15, frozen by
//! openspec/changes/cs-15-logs-viewer/design.md):
//! - `logs_start(request, onEvent: Channel<LogEvent>) -> LogsHandle` — one
//!   `tauri::ipc::Channel` per session (never the event bus); the channel is
//!   bound to the invoking webview by Tauri (window-scoped delivery);
//! - events: `lines {seq, lines, bytes}` / `status {seq, status}`; `seq`
//!   starts at 1, +1 per event of the session (both kinds);
//! - credit: the pump sends a `lines` batch only while
//!   `CreditWindow::can_send()` ([`LOG_CREDIT_WINDOW_BYTES`]); the UI calls
//!   `logs_ack(sessionId, bytes)` after consuming a batch — no ack → the
//!   reader stalls (bounded queue [`LOG_LINE_QUEUE`] → TCP backpressure);
//! - batches: ≤ [`LOG_BATCH_MAX_LINES`] lines, ≤ [`LOG_BATCH_MAX_BYTES`]
//!   (+ at most one line overshoot), flushed every [`LOG_FLUSH_TICK`];
//! - first event: `status live` once the stream is open, or `status failed`
//!   (startup error / open timeout [`LOGS_OPEN_TIMEOUT`]); EOF →
//!   `status ended {reason: eof}`; `logs_stop` / `cluster_disconnect` /
//!   reconnect-replace → best-effort `status ended {reason: stopped}`;
//!   window reload/destroy → aborted silently ([`stop_window_logs`]);
//! - log content is untrusted DATA: never logged (only ids/counts reach
//!   `tracing`), never placed in an error.
//!
//! Wire shape tests: `crates/k8x-core/tests/wire_logs.rs`.

use std::time::Duration;

use k8x_kube::log_stream::{LogLine, PodContainers};
use k8x_kube::logs::LogRequest;
use serde::{Deserialize, Serialize};
use specta::Type;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Credit window per session (bytes of `LogLine::wire_bytes`) — ipc-contract
/// §11.7 frozen here (first UI Channel user).
pub const LOG_CREDIT_WINDOW_BYTES: u32 = 256 * 1024;
/// Max lines per `lines` event.
pub const LOG_BATCH_MAX_LINES: usize = 500;
/// Max bytes per `lines` event (one line may overshoot).
pub const LOG_BATCH_MAX_BYTES: usize = 64 * 1024;
/// Flush tick of the batcher.
pub const LOG_FLUSH_TICK: Duration = Duration::from_millis(50);
/// Bounded reader → pump queue (lines).
pub const LOG_LINE_QUEUE: usize = 256;
/// Live log sessions per cluster (registry cap).
pub const LOG_SESSIONS_PER_CLUSTER_CAP: usize = 8;
/// Live log sessions per window (all clusters).
pub const LOG_SESSIONS_PER_WINDOW_CAP: usize = 16;
/// Upper bound of `tailLines` (= UI ring cap, 03-security "logs 50k lines").
pub const MAX_TAIL_LINES: u32 = 50_000;
/// Upper bound of `sinceSeconds` (1 year).
pub const MAX_SINCE_SECONDS: u32 = 31_536_000;
/// Bound for opening the stream (startup errors surface as `status failed`).
pub const LOGS_OPEN_TIMEOUT: Duration = Duration::from_secs(30);
/// Session ids are `l-<n>` (opaque; never reused).
pub const LOG_SESSION_ID_PREFIX: &str = "l-";
/// Max length of an untrusted `sessionId` argument.
pub const MAX_SESSION_ID_LEN: usize = 64;

/// Argument of `logs_start` (one struct → additive evolution). Untrusted.
#[derive(Debug, Clone, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LogsStartRequest {
    pub cluster_id: String,
    /// DNS-1123 label (never `"*"`).
    pub namespace: String,
    /// DNS-1123 subdomain.
    pub pod: String,
    /// Required: the UI resolves it via `resource_pod_containers` first.
    pub container: String,
    /// `--previous` (terminated instance of a restarted container).
    pub previous: bool,
    /// `-f`; the UI always sends `true` (pause is a view concern).
    pub follow: bool,
    /// `--tail`; `None` = all lines. `1..=MAX_TAIL_LINES`.
    pub tail_lines: Option<u32>,
    /// `--since`; `None` = no bound. `1..=MAX_SINCE_SECONDS`.
    pub since_seconds: Option<u32>,
}

/// Returned by `logs_start`.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct LogsHandle {
    /// `l-<n>`.
    pub session_id: String,
}

/// Why a session ended normally.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Type)]
#[serde(rename_all = "camelCase")]
pub enum LogEndReason {
    /// Stream reached its end (non-follow done, container terminated).
    Eof,
    /// `logs_stop`, `cluster_disconnect` or reconnect-replace.
    Stopped,
}

/// Session state. Wire: internally tagged `state`, camelCase.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum LogStatus {
    /// Stream open; lines may follow.
    Live,
    /// Terminal: ended normally.
    Ended { reason: LogEndReason },
    /// Terminal: startup or mid-stream failure (sanitized, never a body).
    Failed { error: IpcError },
}

/// One message on the session's Channel. Wire: internally tagged `kind`.
#[derive(Debug, Clone, Serialize, Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LogEvent {
    /// ≥ 1 lines in arrival order; `bytes` = Σ `LogLine::wire_bytes` (what
    /// the UI acks).
    Lines {
        seq: u32,
        lines: Vec<LogLine>,
        bytes: u32,
    },
    /// State change.
    Status { seq: u32, status: LogStatus },
}

/// Pure boundary validation + mapping to the CS-04 [`LogRequest`]
/// (`timestamps` is always `true`: the UI toggles display, not the stream).
///
/// Rules: `clusterId` non-empty ≤ 253; `namespace`/`container` DNS-1123
/// label, `pod` DNS-1123 subdomain (CS-04 validator) — failures are
/// [`IpcError::Invalid`] naming the field; `tailLines` `0` or
/// `> MAX_TAIL_LINES` → `Invalid` (`tailLines`); `sinceSeconds` `0` or
/// `> MAX_SINCE_SECONDS` → `Invalid` (`sinceSeconds`).
///
/// # Errors
/// [`IpcError::Invalid`] as above.
pub fn validate_logs_request(req: &LogsStartRequest) -> Result<LogRequest, IpcError> {
    // STUB (cs-15 [red]).
    let _ = req;
    Err(IpcError::Invalid {
        message: "validate_logs_request: not implemented (cs-15 stub)".to_owned(),
    })
}

/// Start a log session (see module docs for the event contract).
///
/// Order (frozen): validate → resolve connection (`notFound`, never
/// auto-connect) → per-window cap ([`LOG_SESSIONS_PER_WINDOW_CAP`]) +
/// registry insert (per-cluster cap) with the connection re-checked under
/// the lock (like `resource_watch_pods`) → spawn reader + pump gated on
/// registration → return the handle. Caps → `Invalid`.
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`] synchronously; API errors
/// arrive as `status failed` on the channel.
#[tauri::command]
#[specta::specta]
pub async fn logs_start(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: LogsStartRequest,
    on_event: tauri::ipc::Channel<LogEvent>,
) -> Result<LogsHandle, IpcError> {
    // STUB (cs-15 [red]).
    let _ = (window, state, request, on_event);
    Err(IpcError::Invalid {
        message: "logs_start: not implemented (cs-15 stub)".to_owned(),
    })
}

/// Acknowledge `bytes` consumed by the UI (credit). Untrusted: applied
/// through `CreditWindow::ack` (clamped to outstanding). Unknown, ended or
/// another window's id → `Ok(())` (idempotent, no effect).
///
/// # Errors
/// [`IpcError::Invalid`] on an empty/oversized id.
#[tauri::command]
#[specta::specta]
pub async fn logs_ack(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    bytes: u32,
) -> Result<(), IpcError> {
    // STUB (cs-15 [red]).
    let _ = (window, state, session_id, bytes);
    Ok(())
}

/// Stop a session of THIS window (idempotent: unknown/ended/foreign id →
/// `Ok(())`). Best-effort final `status ended {reason: stopped}`.
///
/// # Errors
/// [`IpcError::Invalid`] on an empty/oversized id.
#[tauri::command]
#[specta::specta]
pub async fn logs_stop(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<(), IpcError> {
    // STUB (cs-15 [red]).
    let _ = (window, state, session_id);
    Ok(())
}

/// Containers of a pod for the viewer's picker (bounded by
/// `k8x_kube::log_stream::CONTAINERS_TIMEOUT`). Same boundary rules as
/// `logs_start` for `clusterId`/`namespace`/`pod`.
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`]; [`IpcError::K8s`] on API,
/// transport or timeout failures (sanitized).
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_containers(
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodContainers, IpcError> {
    // STUB (cs-15 [red]).
    let _ = (state, cluster_id, namespace, pod);
    Err(IpcError::Invalid {
        message: "resource_pod_containers: not implemented (cs-15 stub)".to_owned(),
    })
}

/// Abort every log session owned by `window_label` (page reload or window
/// destroyed). No final event (the page is gone). Idempotent.
pub async fn stop_window_logs(app: &tauri::AppHandle, window_label: &str) {
    // STUB (cs-15 [red]).
    let _ = (app, window_label);
}

/// Stop every log session of `cluster_id` (disconnect / reconnect-replace),
/// best-effort final `status ended {reason: stopped}`. Idempotent.
pub async fn stop_cluster_logs(state: &AppState, cluster_id: &str) {
    // STUB (cs-15 [red]).
    let _ = (state, cluster_id);
}
