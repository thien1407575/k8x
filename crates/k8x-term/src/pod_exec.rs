//! Pod exec sessions (CS-10b-1, Zone B): an async session registry over
//! `k8x_kube::exec` WebSocket streams, separate from the pty
//! [`crate::session::SessionManager`] (design.md §2/§3.2).
//!
//! Frozen contract: `openspec/changes/cs-10b-pod-exec/design.md` §3.2 —
//! pinned by `crates/k8x-term/tests/pod_exec.rs`. Implementers MUST NOT
//! change signatures, constants, .filter(|r| r.owner.window_label == owner.window_label)ire names or test ids.
//!
//! Rules (implementer):
//! - caps are checked BEFORE the connector is called (a refused open never
//!   reaches the API server); a failed connect frees its slot; ONE connect
//!   per `open` (no retry);
//! - output is credit-gated exactly like CS-10a (`TERMINAL_CREDIT_WINDOW_BYTES`
//!   in flight, reads of ≤ `TERMINAL_READ_CHUNK`, UTF-8 carried across reads
//!   with `Utf8Carry`); `bytes` = UTF-8 length of `data`;
//! - `seq` starts at 1, +1 per event; `Exit` is the last event of a session;
//!   after `close*` returns no event is ever delivered for that session;
//! - every per-session call names the calling window; an id owned by another
//!   window is reported exactly like an unknown id;
//! - stdin/stdout bytes are never logged; tracing = ids + counts only.

use std::collections::{HashMap, VecDeque};
use std::future::Future;
use std::pin::Pin;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

use k8x_core::{CreditWindow, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::exec::{
    EXEC_OPEN_TIMEOUT, ExecChannels, ExecExit, ExecShell, ExecSize, ExecStatusFuture, ExecTarget,
    classify_exec_status, open_exec,
};
use serde::{Deserialize, Serialize};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::sync::Notify;

use crate::session::{
    CLOSE_EXIT_TIMEOUT, TERMINAL_CREDIT_WINDOW_BYTES, TERMINAL_MAX_WRITE_BYTES, TERMINAL_READ_CHUNK,
};
use crate::shell::PtySize;
use crate::utf8::Utf8Carry;

/// Session ids are `x-<n>`, never reused (distinct from local shells `t-<n>`).
pub const POD_EXEC_SESSION_ID_PREFIX: &str = "x-";
/// Live pod exec sessions per process (separate from `TERMINAL_SESSIONS_CAP`).
pub const POD_EXEC_SESSIONS_CAP: usize = 16;
/// Live pod exec sessions per window.
pub const POD_EXEC_SESSIONS_PER_WINDOW_CAP: usize = 8;
/// Bound on one stdin write / resize send to the remote stream.
pub const POD_EXEC_WRITE_TIMEOUT: Duration = Duration::from_secs(5);
/// Exited ids remembered so `close` stays idempotent (oldest dropped first).
pub const POD_EXEC_EXITED_IDS_RETAINED: usize = 256;
/// Longest accepted `clusterId` (same rule as `logs_start`).
pub const MAX_CLUSTER_ID_CHARS: usize = 253;

/// Argument of `pod_exec_open`. Untrusted: names + shell enum + size ONLY —
/// never a command, argv, env, context or kubeconfig.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PodExecOpenRequest {
    pub cluster_id: String,
    pub namespace: String,
    pub pod: String,
    pub container: String,
    pub shell: ExecShell,
    pub cols: u16,
    pub rows: u16,
}

impl PodExecOpenRequest {
    /// Boundary validation: `clusterId` non-blank and ≤ [`MAX_CLUSTER_ID_CHARS`]
    /// chars (`IpcValidation` naming `clusterId`), then `ExecTarget::new`,
    /// then `PtySize::new`.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(ExecTarget, PtySize), K8xError> {
        if self.cluster_id.trim().is_empty() || self.cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
            return Err(K8xError::IpcValidation(format!(
                "clusterId must be a non-empty cluster id (max {MAX_CLUSTER_ID_CHARS} characters)"
            )));
        }
        let target = ExecTarget::new(&self.namespace, &self.pod, &self.container)?;
        let size = PtySize::new(self.cols, self.rows)?;
        Ok((target, size))
    }
}

/// Result of `pod_exec_open`.
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodExecHandle {
    pub session_id: String,
}

/// One event on the session Channel.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum PodExecEvent {
    /// `bytes` = UTF-8 length of `data` (credit unit for `pod_exec_ack`).
    Output { seq: u32, data: String, bytes: u32 },
    /// Last event of the session.
    Exit { seq: u32, exit: ExecExit },
}

/// Receives the session's events (runs on a runtime task; must not block).
pub type PodExecSink = Box<dyn FnMut(PodExecEvent) + Send + 'static>;

/// Future returned by [`ExecConnector::connect`].
pub type ExecConnectFuture = Pin<Box<dyn Future<Output = Result<ExecChannels, K8xError>> + Send>>;

/// Opens the remote streams. Production: [`KubeExecConnector`]; tests inject fakes.
pub trait ExecConnector: Send + Sync {
    fn connect(&self, target: ExecTarget, shell: ExecShell, size: ExecSize) -> ExecConnectFuture;
}

/// Connector over the window's existing connection
/// (`k8x_kube::exec::open_exec(.., EXEC_OPEN_TIMEOUT)`).
pub struct KubeExecConnector {
    conn: Arc<ClusterConnection>,
}

impl KubeExecConnector {
    #[must_use]
    pub fn new(conn: Arc<ClusterConnection>) -> Self {
        Self { conn }
    }
}

impl ExecConnector for KubeExecConnector {
    fn connect(&self, target: ExecTarget, shell: ExecShell, size: ExecSize) -> ExecConnectFuture {
        let conn = Arc::clone(&self.conn);
        Box::pin(async move { open_exec(&conn, &target, shell, size, EXEC_OPEN_TIMEOUT).await })
    }
}

/// Who owns a session: the webview window and the cluster it runs on.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PodExecOwner {
    pub window_label: String,
    pub cluster_id: String,
}

/// Registry of live pod exec sessions (one per process, in `AppState`).
#[derive(Debug, Default)]
pub struct PodExecManager {
    shared: Arc<Shared>,
}

/// Shared bookkeeping. The state lock is std (quick inserts/removes only) and
/// is NEVER held across an await; the pump waits on [`Notify`], not on it.
#[derive(Debug, Default)]
struct Shared {
    state: Mutex<State>,
}

#[derive(Debug, Default)]
struct State {
    sessions: HashMap<String, Arc<Session>>,
    /// Exited ids → owning window (bounded, oldest dropped first) so `close`
    /// stays idempotent and a foreign window still gets the unknown-id error.
    exited: HashMap<String, String>,
    exited_order: VecDeque<String>,
    next_id: u64,
    /// Slots reserved by in-flight `open` calls (cap TOCTOU + cleanup visibility).
    reserved: HashMap<String, Reserved>,
}

/// An in-flight `open` (still in its handshake): who owns it, and whether
/// `close_window` / `close_cluster` ran meanwhile (⇒ it must not go live).
#[derive(Debug)]
struct Reserved {
    owner: PodExecOwner,
    cancelled: bool,
}

/// A cap slot reserved under the state lock; released on drop unless
/// committed (so every failing `open` path frees it — 10a L3).
struct Reservation {
    shared: Arc<Shared>,
    id: String,
    active: bool,
}

impl Reservation {
    /// Insert the session and convert the reservation into a live entry.
    /// `false` = cleanup cancelled this open while it was connecting: nothing
    /// is registered (the caller aborts the channels).
    fn commit(mut self, id: &str, session: &Arc<Session>) -> bool {
        let mut state = lock(&self.shared.state);
        self.active = false;
        match state.reserved.remove(id) {
            Some(r) if !r.cancelled => {
                state.sessions.insert(id.to_owned(), Arc::clone(session));
                true
            }
            _ => false,
        }
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        if self.active {
            lock(&self.shared.state).reserved.remove(&self.id);
        }
    }
}

/// One live exec session. The pump task owns stdout + status; the registry
/// owns stdin/resize/abort. Never crosses IPC; never logged.
struct Session {
    owner: PodExecOwner,
    stdin: tokio::sync::Mutex<Pin<Box<dyn tokio::io::AsyncWrite + Send>>>,
    resize: tokio::sync::mpsc::Sender<ExecSize>,
    /// Called at most once (by `close*`); dropping it without a call still
    /// tears the WebSocket down (`AttachedProcess::drop` aborts its task).
    abort: Mutex<Option<Box<dyn FnOnce() + Send>>>,
    credit: Mutex<CreditWindow>,
    /// Wakes the pump when an ack releases credit (permit semantics: an ack
    /// between the pump's check and its `notified()` is never lost).
    wake: Notify,
    stopped: AtomicBool,
    /// Set under the sink lock when `Exit` is delivered or `close*` ran; a
    /// pump that lost the race never emits afterwards.
    finalized: AtomicBool,
    sink: Arc<Mutex<PodExecSink>>,
}

// Manual `Debug`: never expose stream state or output.
impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("PodExecSession").finish_non_exhaustive()
    }
}

impl PodExecManager {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Steps: (1) caps (process [`POD_EXEC_SESSIONS_CAP`], window
    /// [`POD_EXEC_SESSIONS_PER_WINDOW_CAP`]) are checked before connecting;
    /// (2) `connector.connect(target, shell, size)` once (error returned
    /// verbatim, slot freed); (3) register `x-<n>` and spawn the pump
    /// (stdout as credit-gated `Output`, then status as the last `Exit`).
    ///
    /// # Errors
    /// `IpcValidation` on cap; the connector's error verbatim.
    pub async fn open(
        &self,
        connector: &dyn ExecConnector,
        owner: PodExecOwner,
        target: ExecTarget,
        shell: ExecShell,
        size: PtySize,
        sink: PodExecSink,
    ) -> Result<String, K8xError> {
        // (1) Cap check + slot reservation under ONE lock (concurrent opens
        // cannot overshoot); a never-reused id. No connect on refusal.
        let (session_id, reservation) = {
            let mut state = lock(&self.shared.state);
            if state.sessions.len() + state.reserved.len() >= POD_EXEC_SESSIONS_CAP {
                return Err(K8xError::IpcValidation(format!(
                    "pod exec limit reached ({POD_EXEC_SESSIONS_CAP} per process) — close a pod shell and retry"
                )));
            }
            let window_used = state
                .sessions
                .values()
                .filter(|s| s.owner.window_label == owner.window_label)
                .count()
                + state
                    .reserved
                    .values()
                    .filter(|r| r.owner.window_label == owner.window_label)
                    .count();
            if window_used >= POD_EXEC_SESSIONS_PER_WINDOW_CAP {
                return Err(K8xError::IpcValidation(format!(
                    "pod exec limit reached ({POD_EXEC_SESSIONS_PER_WINDOW_CAP} per window) — close a pod shell and retry"
                )));
            }
            state.next_id += 1;
            let id = format!("{POD_EXEC_SESSION_ID_PREFIX}{}", state.next_id);
            state.reserved.insert(
                id.clone(),
                Reserved {
                    owner: owner.clone(),
                    cancelled: false,
                },
            );
            (
                id.clone(),
                Reservation {
                    shared: Arc::clone(&self.shared),
                    id,
                    active: true,
                },
            )
        };

        // (2) ONE connect; on error the reservation drops and frees the slot
        // (no retry — a 403 must never become a retry storm, design T5).
        let exec_size = ExecSize {
            cols: size.cols,
            rows: size.rows,
        };
        let channels = connector.connect(target, shell, exec_size).await?;
        let ExecChannels {
            stdin,
            stdout,
            resize,
            status,
            abort,
        } = channels;

        // (3) Register BEFORE spawning the pump: a session that ends
        // immediately must find its map entry to remove (10a lesson).
        let session = Arc::new(Session {
            owner,
            stdin: tokio::sync::Mutex::new(stdin),
            resize,
            abort: Mutex::new(Some(abort)),
            credit: Mutex::new(CreditWindow::new(u64::from(TERMINAL_CREDIT_WINDOW_BYTES))),
            wake: Notify::new(),
            stopped: AtomicBool::new(false),
            finalized: AtomicBool::new(false),
            sink: Arc::new(Mutex::new(sink)),
        });
        if !reservation.commit(&session_id, &session) {
            // Cleanup (window/cluster close) ran during the handshake: tear the
            // fresh connection down; nothing was registered, no event emitted.
            stop_session(&session);
            return Err(K8xError::IpcValidation(
                "pod exec session was closed while connecting".to_owned(),
            ));
        }
        tokio::spawn(pump_loop(
            Arc::clone(&session),
            Arc::clone(&self.shared),
            session_id.clone(),
            stdout,
            status,
        ));
        Ok(session_id)
    }

    /// ≤ `TERMINAL_MAX_WRITE_BYTES` else `IpcValidation`; bounded by
    /// [`POD_EXEC_WRITE_TIMEOUT`].
    ///
    /// # Errors
    /// `IpcValidation` (too large, unknown/foreign id, timeout, stream closed).
    pub async fn write(&self, window_label: &str, session_id: &str, data: &[u8]) -> Result<(), K8xError> {
        if data.len() > TERMINAL_MAX_WRITE_BYTES {
            return Err(K8xError::IpcValidation(format!(
                "pod exec write exceeds the maximum size ({TERMINAL_MAX_WRITE_BYTES} bytes) — send smaller chunks"
            )));
        }
        let session = self.live_session(window_label, session_id)?;
        // The stdin lock wait is inside the bound too (a stalled remote must
        // not queue unbounded IPC tasks behind the lock).
        let wrote = tokio::time::timeout(POD_EXEC_WRITE_TIMEOUT, async {
            let mut stdin = session.stdin.lock().await;
            stdin.write_all(data).await?;
            stdin.flush().await
        })
        .await;
        match wrote {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => Err(K8xError::IpcValidation(
                "pod exec session is no longer writable".to_owned(),
            )),
            Err(_) => Err(K8xError::IpcValidation(
                "pod exec write timed out — the session is unresponsive; close it and retry".to_owned(),
            )),
        }
    }

    /// Forward a new size to the remote tty.
    ///
    /// # Errors
    /// `IpcValidation` (unknown/foreign id, timeout).
    pub async fn resize(&self, window_label: &str, session_id: &str, size: PtySize) -> Result<(), K8xError> {
        let session = self.live_session(window_label, session_id)?;
        let sent = tokio::time::timeout(
            POD_EXEC_WRITE_TIMEOUT,
            session.resize.send(ExecSize {
                cols: size.cols,
                rows: size.rows,
            }),
        )
        .await;
        match sent {
            Ok(Ok(())) => Ok(()),
            Ok(Err(_)) => Err(K8xError::IpcValidation(
                "pod exec session is no longer resizable".to_owned(),
            )),
            Err(_) => Err(K8xError::IpcValidation(
                "pod exec resize timed out — the session is unresponsive; close it and retry".to_owned(),
            )),
        }
    }

    /// Release credit (clamped to outstanding) and wake the pump.
    ///
    /// # Errors
    /// `IpcValidation` (unknown/foreign id).
    pub fn ack(&self, window_label: &str, session_id: &str, bytes: u32) -> Result<(), K8xError> {
        let session = self.live_session(window_label, session_id)?;
        // Untrusted `bytes`: CreditWindow::ack clamps to outstanding.
        let applied = lock(&session.credit).ack(u64::from(bytes));
        if applied > 0 {
            session.wake.notify_one();
        }
        Ok(())
    }

    /// Abort the stream and stop the pump; no event is delivered afterwards.
    /// `Ok` for an id of this window that already exited (idempotent).
    ///
    /// # Errors
    /// `IpcValidation` (unknown/foreign id).
    pub async fn close(&self, window_label: &str, session_id: &str) -> Result<(), K8xError> {
        let session = {
            let mut state = lock(&self.shared.state);
            take_live(&mut state, window_label, session_id)?
        };
        if let Some(session) = session {
            stop_session(&session);
        }
        Ok(())
    }

    /// Close every live session of a window (reload/destroy). Returns how many.
    pub async fn close_window(&self, window_label: &str) -> usize {
        self.close_where(|owner| owner.window_label == window_label)
    }

    /// Close every live session on a cluster (disconnect / reconnect-replace).
    pub async fn close_cluster(&self, cluster_id: &str) -> usize {
        self.close_where(|owner| owner.cluster_id == cluster_id)
    }

    /// Live sessions (exited ones do not count).
    #[must_use]
    pub fn len(&self) -> usize {
        lock(&self.shared.state).sessions.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// A live session of THIS window; a foreign or unknown id gets the same
    /// error (never a cross-window handle).
    fn live_session(&self, window_label: &str, session_id: &str) -> Result<Arc<Session>, K8xError> {
        let state = lock(&self.shared.state);
        match state.sessions.get(session_id) {
            Some(s) if s.owner.window_label == window_label => Ok(Arc::clone(s)),
            _ => Err(unknown_exec(session_id)),
        }
    }

    /// Remove + stop every live session whose owner matches and cancel matching
    /// in-flight opens (their `commit` then fails); the state lock
    /// is released before any abort runs.
    fn close_where(&self, matches: impl Fn(&PodExecOwner) -> bool) -> usize {
        let sessions = {
            let mut state = lock(&self.shared.state);
            for reserved in state.reserved.values_mut() {
                if matches(&reserved.owner) {
                    reserved.cancelled = true;
                }
            }
            let ids: Vec<String> = state
                .sessions
                .iter()
                .filter(|(_, s)| matches(&s.owner))
                .map(|(id, _)| id.clone())
                .collect();
            let mut taken = Vec::with_capacity(ids.len());
            for id in ids {
                if let Some(session) = state.sessions.remove(&id) {
                    remember_exited(&mut state, &id, &session.owner.window_label);
                    taken.push(session);
                }
            }
            taken
        };
        let count = sessions.len();
        for session in sessions {
            stop_session(&session);
        }
        count
    }
}

/// Take a live session of `window_label` out of the map (remembering its id
/// so `close` stays idempotent). `Ok(None)` = already exited (idempotent);
/// a foreign window's id is reported exactly like an unknown id.
fn take_live(
    state: &mut State,
    window_label: &str,
    session_id: &str,
) -> Result<Option<Arc<Session>>, K8xError> {
    if let Some(session) = state.sessions.get(session_id) {
        if session.owner.window_label != window_label {
            return Err(unknown_exec(session_id));
        }
        let session = Arc::clone(session);
        state.sessions.remove(session_id);
        remember_exited(state, session_id, window_label);
        return Ok(Some(session));
    }
    match state.exited.get(session_id) {
        Some(owner) if owner == window_label => Ok(None),
        _ => Err(unknown_exec(session_id)),
    }
}

/// Remember an exited id (bounded; oldest dropped first — 10a L7).
fn remember_exited(state: &mut State, session_id: &str, window_label: &str) {
    if state.exited.contains_key(session_id) {
        return;
    }
    state
        .exited
        .insert(session_id.to_owned(), window_label.to_owned());
    state.exited_order.push_back(session_id.to_owned());
    while state.exited_order.len() > POD_EXEC_EXITED_IDS_RETAINED {
        if let Some(old) = state.exited_order.pop_front() {
            state.exited.remove(&old);
        }
    }
}

/// Finalize a session from the outside (`close*`): no event can be delivered
/// afterwards (the finalized flag is set UNDER the sink lock, which every
/// emit also holds), then abort the WebSocket.
fn stop_session(session: &Session) {
    {
        let _sink = lock(&session.sink);
        session.finalized.store(true, Ordering::SeqCst);
    }
    session.stopped.store(true, Ordering::SeqCst);
    session.wake.notify_one();
    if let Some(abort) = lock(&session.abort).take() {
        abort();
    }
}

/// Deliver one event unless the session is finalized. The check and the call
/// share the sink lock with `Exit`/`close`, so nothing follows a final event.
/// `false` = the session was closed (the pump must stop silently).
fn emit(session: &Session, event: PodExecEvent) -> bool {
    let mut sink = lock(&session.sink);
    if session.finalized.load(Ordering::SeqCst) {
        return false;
    }
    (sink)(event);
    true
}

/// Deliver the last event (`Exit`) and unregister. Lost the race against
/// `close*` (already finalized) ⇒ silent: the closer already cleaned up.
fn deliver_exit(session: &Session, shared: &Shared, session_id: &str, seq: u32, exit: ExecExit) {
    {
        let mut sink = lock(&session.sink);
        if session.finalized.load(Ordering::SeqCst) {
            return;
        }
        session.finalized.store(true, Ordering::SeqCst);
        (sink)(PodExecEvent::Exit { seq, exit });
    }
    let mut state = lock(&shared.state);
    state.sessions.remove(session_id);
    remember_exited(&mut state, session_id, &session.owner.window_label);
}

/// Credit-gated output pump: stdout → `Output` while `can_send()`, then the
/// final status as the last `Exit`. Stops silently once `close*` finalized
/// the session. stdout EOF ⇒ await the status ≤ [`CLOSE_EXIT_TIMEOUT`]
/// (none/timeout ⇒ `ConnectionLost`).
async fn pump_loop(
    session: Arc<Session>,
    shared: Arc<Shared>,
    session_id: String,
    mut stdout: Pin<Box<dyn tokio::io::AsyncRead + Send>>,
    status: ExecStatusFuture,
) {
    let mut carry = Utf8Carry::new();
    let mut buf = vec![0u8; TERMINAL_READ_CHUNK];
    let mut seq: u32 = 0;
    loop {
        if session.stopped.load(Ordering::SeqCst) {
            return;
        }
        // Credit gate: read only while outstanding < window (one chunk may
        // overshoot). `wake` has permit semantics — no lost ack wakeup.
        loop {
            if lock(&session.credit).can_send() {
                break;
            }
            if session.stopped.load(Ordering::SeqCst) {
                return;
            }
            session.wake.notified().await;
        }
        match stdout.read(&mut buf).await {
            Ok(0) => break,
            Ok(n) => {
                let text = carry.push(&buf[..n]);
                if !text.is_empty() {
                    seq = seq.saturating_add(1);
                    let bytes = u32::try_from(text.len()).unwrap_or(u32::MAX);
                    // Record BEFORE emitting (CS-15 L2): a racing ack must
                    // not be clamped away.
                    lock(&session.credit).record_sent(u64::from(bytes));
                    if !emit(
                        &session,
                        PodExecEvent::Output {
                            seq,
                            data: text,
                            bytes,
                        },
                    ) {
                        return;
                    }
                }
            }
            Err(_) => break,
        }
    }
    if session.stopped.load(Ordering::SeqCst) {
        return;
    }
    let tail = carry.finish();
    if !tail.is_empty() {
        seq = seq.saturating_add(1);
        let bytes = u32::try_from(tail.len()).unwrap_or(u32::MAX);
        lock(&session.credit).record_sent(u64::from(bytes));
        if !emit(
            &session,
            PodExecEvent::Output {
                seq,
                data: tail,
                bytes,
            },
        ) {
            return;
        }
    }
    let exit = match tokio::time::timeout(CLOSE_EXIT_TIMEOUT, status).await {
        Ok(status) => classify_exec_status(status.as_ref()),
        Err(_) => ExecExit::ConnectionLost,
    };
    seq = seq.saturating_add(1);
    deliver_exit(&session, &shared, &session_id, seq, exit);
}

fn unknown_exec(session_id: &str) -> K8xError {
    K8xError::IpcValidation(format!("unknown pod exec session `{session_id}`"))
}

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
