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

use std::sync::Arc;
use std::time::Duration;

use k8x_core::echo::not_connected_message;
use k8x_core::{CreditWindow, K8xError};
use k8x_kube::log_stream::{
    CONTAINERS_TIMEOUT, IPC_MAX_LINE_BYTES, LogLine, PodContainers, check_log_request, open_log_stream,
    pump_log_lines,
};
use k8x_kube::logs::LogRequest;
use serde::{Deserialize, Serialize};
use specta::Type;
use tauri::Manager as _;
use tokio::sync::{Notify, mpsc, oneshot};
use tokio::time::{MissedTickBehavior, interval};

use crate::ipc_error::IpcError;
use crate::state::{AppState, LogEntry};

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
    // clusterId: non-empty (not whitespace-only), ≤ 253 characters.
    if req.cluster_id.trim().is_empty() || req.cluster_id.chars().count() > 253 {
        return Err(IpcError::Invalid {
            message: "clusterId must be a non-empty cluster id (max 253 characters)".to_owned(),
        });
    }

    let log_req = LogRequest {
        namespace: req.namespace.clone(),
        pod: req.pod.clone(),
        container: Some(req.container.clone()),
        tail: req.tail_lines,
        follow: req.follow,
        previous: req.previous,
        since_secs: req.since_seconds.map(i64::from),
        // The UI toggles timestamp DISPLAY only — the stream always carries
        // them (design.md §Lệch có chủ đích 4).
        timestamps: true,
    };

    // Names: CS-04 DNS-1123 rules (0-request guarantee), surfaced as Invalid
    // naming the offending field — never as Config at the IPC boundary.
    if let Err(err) = check_log_request(&log_req) {
        let message = match err {
            K8xError::Config { path, message } => format!("{path}: {message}"),
            other => other.to_string(),
        };
        return Err(IpcError::Invalid { message });
    }

    if let Some(tail) = req.tail_lines
        && (tail == 0 || tail > MAX_TAIL_LINES)
    {
        return Err(IpcError::Invalid {
            message: format!("tailLines must be between 1 and {MAX_TAIL_LINES} (or null for all)"),
        });
    }
    if let Some(since) = req.since_seconds
        && (since == 0 || since > MAX_SINCE_SECONDS)
    {
        return Err(IpcError::Invalid {
            message: format!("sinceSeconds must be between 1 and {MAX_SINCE_SECONDS} (or null)"),
        });
    }

    Ok(log_req)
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
    // --- boundary validation (untrusted; before any lock/spawn/network) ---
    let log_req = validate_logs_request(&request)?;

    // CS-23 F1: resolve the claim against this window's binding BEFORE any
    // connection/session lookup (the client id never selects the cluster).
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;

    // Cluster must already be connected (never auto-connect). Clone the Arc
    // and release the lock before spawning.
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;

    let app = window.app_handle().clone();
    let window_label = window.label().to_owned();

    let (line_tx, line_rx) = mpsc::channel(LOG_LINE_QUEUE);
    let (open_tx, open_rx) = oneshot::channel::<Result<(), K8xError>>();
    let (res_tx, res_rx) = oneshot::channel::<Result<(), K8xError>>();
    let (go_tx, go_rx) = oneshot::channel::<()>();
    let (stop_tx, stop_rx) = oneshot::channel::<()>();
    let (id_tx, id_rx) = oneshot::channel::<String>();
    let credit = Arc::new(tokio::sync::Mutex::new(CreditWindow::new(u64::from(
        LOG_CREDIT_WINDOW_BYTES,
    ))));
    let wake = Arc::new(Notify::new());

    // Reader task — gated on `go` so a cap/disconnect rejection never touches
    // the network (CS-06 HIGH-1 pattern). Opens the stream (bounded by
    // LOGS_OPEN_TIMEOUT), reports the open result, then pumps lines into the
    // bounded queue; a full queue stalls the HTTP read (TCP backpressure).
    let reader_conn = Arc::clone(&conn);
    let reader_req = log_req.clone();
    let reader = tauri::async_runtime::spawn(async move {
        if go_rx.await.is_err() {
            return; // rejected before registration
        }
        let opened =
            tokio::time::timeout(LOGS_OPEN_TIMEOUT, open_log_stream(&reader_conn, &reader_req)).await;
        let byte_reader = match opened {
            Ok(Ok(r)) => {
                let _ = open_tx.send(Ok(()));
                r
            }
            Ok(Err(e)) => {
                let _ = open_tx.send(Err(e));
                return;
            }
            Err(_elapsed) => {
                let _ = open_tx.send(Err(K8xError::K8s {
                    code: k8x_core::K8sErrorCode::Unknown,
                    reason: "timeout".to_owned(),
                    hint: "opening the log stream timed out — check cluster connectivity and retry"
                        .to_owned(),
                }));
                return;
            }
        };
        let result = pump_log_lines(byte_reader, reader_req.timestamps, IPC_MAX_LINE_BYTES, &line_tx).await;
        // res_tx drops if the pump already went away (RecvErr → `stopped`).
        let _ = res_tx.send(result);
    });

    // Pump task — gated on the session id (sent only after registration).
    let pump_ctx = PumpCtx {
        app: app.clone(),
        session_id_rx: id_rx,
    };
    let pump_io = PumpIo {
        on_event,
        line_rx,
        open_rx,
        res_rx,
        stop_rx,
        credit: Arc::clone(&credit),
        wake: Arc::clone(&wake),
    };
    let pump = tauri::async_runtime::spawn(run_pump(pump_ctx, pump_io));

    // Reserve the session id under the logs lock: re-check the connection is
    // still the same Arc AND this window is still bound to the cluster
    // (CS-23-2c MEDIUM-1 — disconnect/reconnect/rebind cannot orphan a
    // session), enforce the per-window cap, then insert (per-cluster cap).
    // Lock order: logs → connections (never nested with watches).
    let conn_check = Arc::clone(&conn);
    let inserted = {
        let mut reg = state.logs.lock().await;
        let still_connected = state
            .connections
            .lock()
            .await
            .get(&cluster_id)
            .is_some_and(|c| Arc::ptr_eq(c, &conn_check))
            && crate::window::window_is_bound(&state, &window_label, &cluster_id);
        if !still_connected {
            reader.abort();
            pump.abort();
            return Err(IpcError::NotFound {
                message: not_connected_message(&cluster_id),
            });
        }
        if reg.count_where(|e| e.window_label == window_label) >= LOG_SESSIONS_PER_WINDOW_CAP {
            reader.abort();
            pump.abort();
            return Err(IpcError::Invalid {
                message: format!(
                    "log session cap reached for this window (max {LOG_SESSIONS_PER_WINDOW_CAP}) — close a logs tab and retry"
                ),
            });
        }
        reg.insert(
            &cluster_id,
            LogEntry {
                window_label: window_label.clone(),
                reader,
                pump,
                credit,
                wake,
                stop: stop_tx,
            },
        )
    };
    let session_id = match inserted {
        Ok(id) => id,
        Err(e) => {
            // insert failed (per-cluster cap): the gated tasks never ran.
            return Err(IpcError::from(e));
        }
    };
    drop(conn_check);

    // Registered → hand the pump its id and let the reader start.
    let _ = id_tx.send(session_id.clone());
    let _ = go_tx.send(());
    tracing::debug!(session_id = %session_id, cluster_id = %cluster_id, "logs session registered");

    Ok(LogsHandle { session_id })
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
    validate_session_id(&session_id)?;
    // Only the owning window may release credit; unknown/ended/foreign id is
    // a no-op. Clone the shared handles out and release the registry lock
    // before locking credit (no nested locks).
    let handles = {
        let reg = state.logs.lock().await;
        match reg.get(&session_id) {
            Some(e) if e.window_label == window.label() => (Arc::clone(&e.credit), Arc::clone(&e.wake)),
            _ => return Ok(()),
        }
    };
    // Untrusted `bytes`: CreditWindow::ack clamps to outstanding (over-ack can
    // never grant credit beyond the window).
    let applied = handles.0.lock().await.ack(u64::from(bytes));
    if applied > 0 {
        handles.1.notify_one();
    }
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
    validate_session_id(&session_id)?;
    // Only the owning window may stop; unknown/ended/foreign id is a no-op.
    let entry = {
        let mut reg = state.logs.lock().await;
        if reg
            .get(&session_id)
            .is_some_and(|e| e.window_label == window.label())
        {
            reg.remove(&session_id)
        } else {
            None
        }
    };
    if let Some(entry) = entry {
        // Signal the pump to finalize (best-effort `ended {stopped}`) and abort
        // the reader. The pump unregisters idempotently (already removed).
        let _ = entry.stop.send(());
        entry.reader.abort();
        tracing::debug!(session_id = %session_id, "logs session stopped");
    }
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
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodContainers, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    // ns/pod: CS-04 DNS-1123 rules, surfaced as Invalid (0-request guarantee).
    check_log_request(&LogRequest {
        namespace: namespace.clone(),
        pod: pod.clone(),
        ..LogRequest::default()
    })
    .map_err(|e| match e {
        K8xError::Config { path, message } => IpcError::Invalid {
            message: format!("{path}: {message}"),
        },
        other => IpcError::from(other),
    })?;

    // Clone the Arc and release the lock BEFORE the network call.
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;

    k8x_kube::log_stream::pod_containers(&conn, &namespace, &pod, CONTAINERS_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// Abort every log session owned by `window_label` (page reload or window
/// destroyed). No final event (the page is gone). Idempotent.
pub async fn stop_window_logs(app: &tauri::AppHandle, window_label: &str) {
    let state = app.state::<AppState>();
    let gone: Vec<LogEntry> = state
        .logs
        .lock()
        .await
        .remove_where(|e| e.window_label == window_label);
    for entry in gone {
        // Abort BOTH tasks: the pump must not emit a final event to a page
        // that is gone (design.md §Pump — stop_window_logs sends nothing).
        entry.reader.abort();
        entry.pump.abort();
    }
}

/// Stop every log session of `cluster_id` (disconnect / reconnect-replace),
/// best-effort final `status ended {reason: stopped}`. Idempotent.
pub async fn stop_cluster_logs(state: &AppState, cluster_id: &str) {
    let gone: Vec<LogEntry> = state.logs.lock().await.remove_by_cluster(cluster_id);
    for entry in gone {
        let _ = entry.stop.send(());
        entry.reader.abort();
    }
}

/// Boundary check for the untrusted `sessionId` argument (empty/oversized →
/// Invalid). Unknown/ended/foreign ids are handled by the callers as no-ops.
fn validate_session_id(session_id: &str) -> Result<(), IpcError> {
    if session_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`sessionId` must not be empty — provide a value and retry".to_owned(),
        });
    }
    if session_id.chars().count() > MAX_SESSION_ID_LEN {
        return Err(IpcError::Invalid {
            message: format!(
                "`sessionId` is too long (max {MAX_SESSION_ID_LEN} chars) — shorten the value and retry"
            ),
        });
    }
    Ok(())
}

/// Boundary check for the untrusted `clusterId` argument (same rules as
/// `validate_logs_request`).
fn validate_cluster_id(cluster_id: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() || cluster_id.chars().count() > 253 {
        return Err(IpcError::Invalid {
            message: "clusterId must be a non-empty cluster id (max 253 characters)".to_owned(),
        });
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// IPC pump (CS-15) — batches lines under credit and drives the session Channel.
// ---------------------------------------------------------------------------

/// Identity/registration side of the pump (grouped to stay under clippy's
/// argument threshold, like CS-06's `PumpContext`).
struct PumpCtx {
    app: tauri::AppHandle,
    /// Session id, sent right after registration (gates the pump).
    session_id_rx: oneshot::Receiver<String>,
}

/// Channel/credit side of the pump.
struct PumpIo {
    on_event: tauri::ipc::Channel<LogEvent>,
    line_rx: mpsc::Receiver<LogLine>,
    open_rx: oneshot::Receiver<Result<(), K8xError>>,
    res_rx: oneshot::Receiver<Result<(), K8xError>>,
    stop_rx: oneshot::Receiver<()>,
    credit: Arc<tokio::sync::Mutex<CreditWindow>>,
    wake: Arc<Notify>,
}

/// Why the pump left its main select loop.
enum Exit {
    /// `Channel::send` failed (window gone) — stop and unregister, no event.
    EmitFailed,
    /// `logs_stop` / `stop_cluster_logs` fired the stop signal.
    Stopped,
    /// The line queue closed (reader returned) — finalize by the reader result.
    FeedDone,
}

/// A batch being assembled (≤ LOG_BATCH_MAX_LINES / LOG_BATCH_MAX_BYTES, one
/// line may overshoot the byte cap).
struct Batch {
    lines: Vec<LogLine>,
    bytes: usize,
}

impl Batch {
    fn new() -> Self {
        Self {
            lines: Vec::new(),
            bytes: 0,
        }
    }
    fn push(&mut self, line: LogLine) {
        self.bytes += line.wire_bytes();
        self.lines.push(line);
    }
    fn is_empty(&self) -> bool {
        self.lines.is_empty()
    }
    fn full(&self) -> bool {
        self.lines.len() >= LOG_BATCH_MAX_LINES || self.bytes >= LOG_BATCH_MAX_BYTES
    }
    fn take(&mut self) -> (Vec<LogLine>, usize) {
        let bytes = self.bytes;
        self.bytes = 0;
        (std::mem::take(&mut self.lines), bytes)
    }
}

/// Outcome of a flush attempt.
enum Flush {
    /// Nothing to send.
    Idle,
    /// Batch pending but the credit window is exhausted — stop reading.
    NoCredit,
    /// A batch was sent.
    Sent,
    /// `Channel::send` failed — the window is gone.
    EmitFailed,
}

/// Send the pending batch iff credit allows; record the bytes against the
/// window. Never drops lines: on `NoCredit` the batch stays assembled.
async fn flush_if_credit(
    on_event: &tauri::ipc::Channel<LogEvent>,
    seq: &mut u32,
    batch: &mut Batch,
    credit: &tokio::sync::Mutex<CreditWindow>,
) -> Flush {
    if batch.is_empty() {
        return Flush::Idle;
    }
    let mut cr = credit.lock().await;
    if !cr.can_send() {
        return Flush::NoCredit;
    }
    let (lines, bytes) = batch.take();
    *seq += 1;
    let event = LogEvent::Lines {
        seq: *seq,
        lines,
        bytes: bytes as u32,
    };
    // Record BEFORE sending (security review L2): an ack for this batch that
    // wins the lock race must not be clamped away. A failed send ends the
    // session, so no rollback is needed.
    cr.record_sent(bytes as u64);
    drop(cr);
    if on_event.send(event).is_err() {
        return Flush::EmitFailed;
    }
    Flush::Sent
}

/// Send one status event; `false` when the channel is gone.
fn send_status(on_event: &tauri::ipc::Channel<LogEvent>, seq: &mut u32, status: LogStatus) -> bool {
    *seq += 1;
    on_event.send(LogEvent::Status { seq: *seq, status }).is_ok()
}

/// Drain the remaining batch under credit, waiting for acks when exhausted
/// (EOF/error finalize). Returns `false` if stopped or the channel died.
async fn drain_batch(
    on_event: &tauri::ipc::Channel<LogEvent>,
    seq: &mut u32,
    batch: &mut Batch,
    credit: &tokio::sync::Mutex<CreditWindow>,
    wake: &Notify,
    stop_rx: &mut oneshot::Receiver<()>,
) -> bool {
    loop {
        match flush_if_credit(on_event, seq, batch, credit).await {
            Flush::Idle => return true,
            Flush::Sent => continue,
            Flush::EmitFailed => return false,
            Flush::NoCredit => {
                tokio::select! {
                    _ = wake.notified() => {}
                    _ = &mut *stop_rx => return false,
                }
            }
        }
    }
}

/// Remove this session from app state and abort its tasks (no-op if already
/// ended). Idempotent — safe after an explicit stop/disconnect.
async fn unregister(app: &tauri::AppHandle, session_id: &str) {
    let state = app.state::<AppState>();
    let entry = { state.logs.lock().await.remove(session_id) };
    if let Some(entry) = entry {
        entry.reader.abort();
        entry.pump.abort();
    }
}

/// The IPC pump task (design.md §Pump — frozen). Never logs line content:
/// only the session id and counts reach `tracing`.
async fn run_pump(ctx: PumpCtx, io: PumpIo) {
    let PumpCtx { app, session_id_rx } = ctx;
    let PumpIo {
        on_event,
        mut line_rx,
        open_rx,
        res_rx,
        mut stop_rx,
        credit,
        wake,
    } = io;

    // Gated on registration: the id arrives only after the session is in the
    // registry. A dropped sender means registration failed (already aborted).
    let Ok(session_id) = session_id_rx.await else {
        return;
    };

    let mut seq: u32 = 0;
    let mut batch = Batch::new();

    // --- first event: `live` once the stream opens, else `failed` ---
    let open = tokio::select! {
        r = open_rx => r,
        _ = &mut stop_rx => {
            let _ = send_status(&on_event, &mut seq, LogStatus::Ended { reason: LogEndReason::Stopped });
            unregister(&app, &session_id).await;
            return;
        }
    };
    match open {
        Ok(Ok(())) => {
            if !send_status(&on_event, &mut seq, LogStatus::Live) {
                unregister(&app, &session_id).await;
                return;
            }
        }
        Ok(Err(e)) => {
            let _ = send_status(
                &on_event,
                &mut seq,
                LogStatus::Failed {
                    error: IpcError::from(e),
                },
            );
            unregister(&app, &session_id).await;
            return;
        }
        Err(_) => {
            // Reader aborted before reporting open (window cleanup) — silent.
            unregister(&app, &session_id).await;
            return;
        }
    }

    // --- main loop: batch lines, flush on full/tick/ack, only under credit ---
    let mut ticker = interval(LOG_FLUSH_TICK);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut can_send = true;

    let exit = loop {
        let flush_now;
        tokio::select! {
            biased;
            _ = &mut stop_rx => break Exit::Stopped,
            _ = wake.notified() => { flush_now = !batch.is_empty(); }
            _ = ticker.tick() => { flush_now = !batch.is_empty(); }
            maybe = line_rx.recv(), if can_send => match maybe {
                Some(line) => {
                    batch.push(line);
                    flush_now = batch.full();
                }
                None => break Exit::FeedDone,
            },
        }
        if flush_now
            && let Flush::EmitFailed = flush_if_credit(&on_event, &mut seq, &mut batch, &credit).await
        {
            break Exit::EmitFailed;
        }
        // Exhausted credit ⇒ stop recv'ing (the bounded queue then stalls the
        // reader → TCP backpressure). Never buffer beyond batch + queue.
        can_send = credit.lock().await.can_send();
    };

    // --- finalize ---
    match exit {
        Exit::EmitFailed => {
            tracing::debug!(session_id = %session_id, "logs pump: channel send failed, unregistering");
        }
        Exit::Stopped => {
            // Best-effort: flush only if credit is available now, then stopped.
            let _ = flush_if_credit(&on_event, &mut seq, &mut batch, &credit).await;
            let _ = send_status(
                &on_event,
                &mut seq,
                LogStatus::Ended {
                    reason: LogEndReason::Stopped,
                },
            );
        }
        Exit::FeedDone => {
            let status = match res_rx.await {
                Ok(Err(e)) => LogStatus::Failed {
                    error: IpcError::from(e),
                },
                // Ok(()) (EOF) or RecvErr (reader aborted) → ended eof/stopped.
                Ok(Ok(())) => LogStatus::Ended {
                    reason: LogEndReason::Eof,
                },
                Err(_) => LogStatus::Ended {
                    reason: LogEndReason::Stopped,
                },
            };
            // Flush everything still batched (under credit), then the status.
            if drain_batch(&on_event, &mut seq, &mut batch, &credit, &wake, &mut stop_rx).await {
                let _ = send_status(&on_event, &mut seq, status);
            }
        }
    }

    unregister(&app, &session_id).await;
}
