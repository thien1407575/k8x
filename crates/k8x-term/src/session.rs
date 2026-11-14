//! Terminal session manager (CS-10a, design.md §3.2).
//!
//! One session = one pty running the user's shell with the pinned overlay
//! kubeconfig first in `KUBECONFIG`. Threads per session: reader (credit-gated
//! output → [`SessionEvent::Output`]), waiter (shell exit → remove overlay →
//! [`SessionEvent::Exit`]), pin poller ([`crate::pin::PinMonitor`]).
//! The overlay is removed ONLY after the shell process exited (MUST 5).
//! Nothing here logs terminal output or overlay content (MUST 9).

use std::collections::{HashMap, HashSet};
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use k8x_core::{CreditWindow, K8xError};
use k8x_kube::kubeconfig::overlay::{
    KUBECONFIG_SEPARATOR, OverlayFile, OverlayStore, build_overlay, kubeconfig_env_value,
};
// Re-exported for `k8x-app` (no direct `kube` dependency there): the caller
// reads the user's merged kubeconfig (`Kubeconfig::read()`) and passes it to
// [`SessionManager::open`] (design.md §2/§3.3). Additive — no signature change.
pub use kube::config::{Kubeconfig, KubeconfigError};
use portable_pty::{Child, ChildKiller, MasterPty, PtySize as RawPtySize, native_pty_system};

use crate::pin::{NotAppliedReason, PinMonitor, PinStatus};
use crate::shell::{PtySize, ShellCommand, base_command, build_command, is_wsl_program};
use crate::utf8::Utf8Carry;

/// Session ids are `t-<n>` (opaque; never reused).
pub const TERMINAL_SESSION_ID_PREFIX: &str = "t-";
/// Live sessions per [`SessionManager`] (process).
pub const TERMINAL_SESSIONS_CAP: usize = 16;
/// Live sessions per window (enforced by `k8x-app`).
pub const TERMINAL_SESSIONS_PER_WINDOW_CAP: usize = 8;
/// Credit window per session (ipc-contract §7.2).
pub const TERMINAL_CREDIT_WINDOW_BYTES: u32 = 256 * 1024;
/// Max bytes of one `terminal_write`.
pub const TERMINAL_MAX_WRITE_BYTES: usize = 64 * 1024;
/// pty read chunk.
pub const TERMINAL_READ_CHUNK: usize = 16 * 1024;
/// Overlay poll period of the pin monitor.
pub const PIN_POLL_INTERVAL: Duration = Duration::from_millis(1000);
/// Max wait for the shell to exit on close before the overlay is removed.
pub const CLOSE_EXIT_TIMEOUT: Duration = Duration::from_secs(5);

/// Rust-only open request (the app validates IPC input and builds this).
#[derive(Debug, Clone)]
pub struct OpenSpec {
    pub context: String,
    pub namespace: Option<String>,
    pub size: PtySize,
    pub shell: ShellCommand,
    /// The user's `KUBECONFIG` as read (read-only) by the caller.
    pub user_kubeconfig: Option<OsString>,
    /// `overlay::default_kubeconfig_path()` resolved by the caller.
    pub default_kubeconfig: Option<PathBuf>,
}

/// Event delivered to the session sink (k8x-app maps it to the wire).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionEvent {
    Output(String),
    Pin(PinStatus),
    /// Shell exited; the overlay is already removed when this is sent.
    Exit {
        code: Option<u32>,
    },
}

/// Receives the events of one session (called from session threads).
pub type EventSink = Box<dyn FnMut(SessionEvent) + Send + 'static>;

/// Result of [`SessionManager::open`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenedSession {
    pub session_id: String,
    pub pin: PinStatus,
}

/// Shared, thread-safe bookkeeping of live + exited sessions.
#[derive(Debug, Default)]
struct Shared {
    state: Mutex<State>,
}

#[derive(Debug, Default)]
struct State {
    sessions: HashMap<String, Arc<Session>>,
    /// Ids that have exited — kept so `close` stays idempotent.
    exited: HashSet<String>,
    next_id: u64,
}

/// One live session. Interior mutability lets the reader/waiter/pin threads and
/// the IPC commands share it. Never crosses IPC.
struct Session {
    overlay_path: Option<PathBuf>,
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    credit: Mutex<CreditWindow>,
    credit_cv: Condvar,
    stopped: AtomicBool,
    pin: Mutex<PinStatus>,
    overlay: Mutex<Option<OverlayFile>>,
    exit_done: Mutex<bool>,
    exit_cv: Condvar,
    stop_mutex: Mutex<()>,
    stop_cv: Condvar,
}

// Manual `Debug`: never expose terminal output, overlay content or env (MUST 9).
impl std::fmt::Debug for Session {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Session").finish_non_exhaustive()
    }
}

/// Owns the overlay store and all live sessions of the process.
#[derive(Debug)]
pub struct SessionManager {
    store: OverlayStore,
    shared: Arc<Shared>,
}

impl SessionManager {
    /// New manager over a per-instance overlay store.
    pub fn new(store: OverlayStore) -> Self {
        Self {
            store,
            shared: Arc::new(Shared::default()),
        }
    }

    /// Open one session (design.md §3.2 steps 1–5).
    ///
    /// # Errors
    /// Validation / overlay / spawn errors; never contain overlay content.
    pub fn open(&self, kc: &Kubeconfig, spec: OpenSpec, sink: EventSink) -> Result<OpenedSession, K8xError> {
        // Step 2: validate + build the overlay struct (no spawn on failure).
        let overlay = build_overlay(kc, &spec.context, spec.namespace.as_deref())?;
        let wsl = is_wsl_program(&spec.shell.program);

        // Step 1: cap check + allocate a never-reused id.
        let session_id = {
            let mut state = lock(&self.shared.state);
            if state.sessions.len() >= TERMINAL_SESSIONS_CAP {
                return Err(K8xError::IpcValidation(
                    "terminal session limit reached — close a terminal and retry".to_owned(),
                ));
            }
            state.next_id += 1;
            format!("{TERMINAL_SESSION_ID_PREFIX}{}", state.next_id)
        };

        // Step 3: write the overlay + build KUBECONFIG (skipped for WSL).
        let (overlay_file, kubeconfig_env) = if wsl {
            (None, None)
        } else {
            let file = self.store.create(&session_id, &overlay)?;
            let env = match kubeconfig_env_value(
                file.path(),
                spec.user_kubeconfig.as_deref(),
                spec.default_kubeconfig.as_deref(),
                KUBECONFIG_SEPARATOR,
            ) {
                Ok(value) => value,
                Err(err) => {
                    let _ = file.remove();
                    return Err(err);
                }
            };
            (Some(file), Some(env))
        };

        // Step 4: spawn the pty (clean up the overlay on failure).
        let (child, master, reader, writer) =
            match spawn_pty(&spec.shell, spec.size, kubeconfig_env.as_deref()) {
                Ok(parts) => parts,
                Err(err) => {
                    if let Some(file) = overlay_file {
                        let _ = file.remove();
                    }
                    return Err(err);
                }
            };

        let initial_pin = if wsl {
            PinStatus::NotApplied {
                reason: NotAppliedReason::WslShell,
            }
        } else {
            PinStatus::Applied
        };
        let pinned_namespace = overlay.context().context.namespace.clone();
        let overlay_path = overlay_file.as_ref().map(|f| f.path().to_path_buf());
        let killer = child.clone_killer();
        let session = Arc::new(Session {
            overlay_path: overlay_path.clone(),
            writer: Mutex::new(writer),
            master: Mutex::new(Some(master)),
            killer: Mutex::new(killer),
            credit: Mutex::new(CreditWindow::new(u64::from(TERMINAL_CREDIT_WINDOW_BYTES))),
            credit_cv: Condvar::new(),
            stopped: AtomicBool::new(false),
            pin: Mutex::new(initial_pin.clone()),
            overlay: Mutex::new(overlay_file),
            exit_done: Mutex::new(false),
            exit_cv: Condvar::new(),
            stop_mutex: Mutex::new(()),
            stop_cv: Condvar::new(),
        });
        let sink = Arc::new(Mutex::new(sink));

        // Register the session BEFORE spawning its threads. A shell that exits
        // immediately can reach `waiter_loop`'s `sessions.remove` before `open`
        // returns; if the entry were inserted only afterwards, that removal
        // would be a no-op and the dead session would leak into the map (and
        // both caps) forever. Inserting first makes the waiter's removal win.
        lock(&self.shared.state)
            .sessions
            .insert(session_id.clone(), Arc::clone(&session));

        // Step 5: reader + pin threads, then the waiter that joins them.
        let reader_handle = {
            let session = Arc::clone(&session);
            let sink = Arc::clone(&sink);
            std::thread::spawn(move || reader_loop(reader, &session, &sink))
        };
        let pin_handle = if wsl {
            None
        } else {
            let path = overlay_path.unwrap_or_default();
            let monitor = PinMonitor::new(path, spec.context.clone(), pinned_namespace);
            let session = Arc::clone(&session);
            let sink = Arc::clone(&sink);
            Some(std::thread::spawn(move || pin_loop(monitor, &session, &sink)))
        };
        {
            let session = Arc::clone(&session);
            let sink = Arc::clone(&sink);
            let shared = Arc::clone(&self.shared);
            let id = session_id.clone();
            std::thread::spawn(move || {
                waiter_loop(child, &session, &sink, &shared, &id, (reader_handle, pin_handle));
            });
        }

        Ok(OpenedSession {
            session_id,
            pin: initial_pin,
        })
    }

    /// Write user input (≤ [`TERMINAL_MAX_WRITE_BYTES`]).
    ///
    /// # Errors
    /// Unknown id / too large / pty error.
    pub fn write(&self, session_id: &str, data: &[u8]) -> Result<(), K8xError> {
        if data.len() > TERMINAL_MAX_WRITE_BYTES {
            return Err(K8xError::IpcValidation(
                "terminal write exceeds the maximum size".to_owned(),
            ));
        }
        let session = self.live_session(session_id)?;
        let mut writer = lock(&session.writer);
        writer
            .write_all(data)
            .and_then(|()| writer.flush())
            .map_err(|_| K8xError::IpcValidation("terminal session is no longer writable".to_owned()))
    }

    /// Resize the pty.
    ///
    /// # Errors
    /// Unknown id / pty error.
    pub fn resize(&self, session_id: &str, size: PtySize) -> Result<(), K8xError> {
        let session = self.live_session(session_id)?;
        let master = lock(&session.master);
        let Some(master) = master.as_ref() else {
            return Err(unknown_session());
        };
        master
            .resize(raw_size(size))
            .map_err(|_| K8xError::IpcValidation("terminal resize failed".to_owned()))
    }

    /// Release output credit (clamped) and wake the reader.
    ///
    /// # Errors
    /// Unknown id.
    pub fn ack(&self, session_id: &str, bytes: u32) -> Result<(), K8xError> {
        let session = self.live_session(session_id)?;
        let applied = lock(&session.credit).ack(u64::from(bytes));
        if applied > 0 {
            session.credit_cv.notify_all();
        }
        Ok(())
    }

    /// Kill the shell, wait ≤ [`CLOSE_EXIT_TIMEOUT`], THEN remove the overlay.
    ///
    /// # Errors
    /// Unknown id.
    pub fn close(&self, session_id: &str) -> Result<(), K8xError> {
        let session = {
            let state = lock(&self.shared.state);
            if let Some(session) = state.sessions.get(session_id) {
                Arc::clone(session)
            } else if state.exited.contains(session_id) {
                return Ok(());
            } else {
                return Err(unknown_session());
            }
        };
        // Best-effort kill; the waiter performs exit + overlay removal.
        let _ = lock(&session.killer).kill();
        let mut done = lock(&session.exit_done);
        let deadline = Instant::now() + CLOSE_EXIT_TIMEOUT;
        while !*done {
            let left = deadline.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            let (guard, timeout) = session
                .exit_cv
                .wait_timeout(done, left)
                .unwrap_or_else(|e| e.into_inner());
            done = guard;
            if timeout.timed_out() && !*done {
                break;
            }
        }
        Ok(())
    }

    /// Rust-only (tests/diagnostics) — never crosses IPC.
    pub fn overlay_path(&self, session_id: &str) -> Option<PathBuf> {
        let state = lock(&self.shared.state);
        state
            .sessions
            .get(session_id)
            .and_then(|s| s.overlay_path.clone())
    }

    /// Current pin status of a session.
    pub fn pin_status(&self, session_id: &str) -> Option<PinStatus> {
        let session = {
            let state = lock(&self.shared.state);
            state.sessions.get(session_id).map(Arc::clone)
        };
        session.map(|s| lock(&s.pin).clone())
    }

    /// Number of live sessions.
    pub fn len(&self) -> usize {
        lock(&self.shared.state).sessions.len()
    }

    /// No live session.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    fn live_session(&self, session_id: &str) -> Result<Arc<Session>, K8xError> {
        let state = lock(&self.shared.state);
        state
            .sessions
            .get(session_id)
            .map(Arc::clone)
            .ok_or_else(unknown_session)
    }
}

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

fn unknown_session() -> K8xError {
    K8xError::IpcValidation("unknown terminal session".to_owned())
}

fn pty_err(message: &str) -> K8xError {
    K8xError::config("<terminal>", message)
}

fn raw_size(size: PtySize) -> RawPtySize {
    RawPtySize {
        rows: size.rows,
        cols: size.cols,
        pixel_width: 0,
        pixel_height: 0,
    }
}

type PtyParts = (
    Box<dyn Child + Send + Sync>,
    Box<dyn MasterPty + Send>,
    Box<dyn Read + Send>,
    Box<dyn Write + Send>,
);

/// Spawn the shell in a pty. `kubeconfig_env = None` (WSL) leaves `KUBECONFIG`
/// unchanged; otherwise it is set on the builder only (MUST 6).
fn spawn_pty(
    shell: &ShellCommand,
    size: PtySize,
    kubeconfig_env: Option<&std::ffi::OsStr>,
) -> Result<PtyParts, K8xError> {
    let builder = match kubeconfig_env {
        Some(env) => build_command(shell, env),
        None => base_command(shell),
    };
    let system = native_pty_system();
    let pair = system
        .openpty(raw_size(size))
        .map_err(|_| pty_err("cannot open a pseudo terminal"))?;
    let child = pair
        .slave
        .spawn_command(builder)
        .map_err(|_| pty_err("cannot spawn the shell"))?;
    // Release the slave's reference so dropping the master later closes the pty.
    drop(pair.slave);
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| pty_err("cannot clone the pty reader"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|_| pty_err("cannot take the pty writer"))?;
    Ok((child, pair.master, reader, writer))
}

/// ConPTY (created with `INHERIT_CURSOR`) emits a cursor-position query
/// (`ESC[6n`) and blocks the shell until the terminal reports a position. Answer
/// it at the top-left and strip the query so the UI's xterm does not answer a
/// second time. A no-op (borrowed) when the chunk holds no query.
fn answer_conpty_queries<'a>(session: &Session, chunk: &'a [u8]) -> std::borrow::Cow<'a, [u8]> {
    const DSR: &[u8] = b"\x1b[6n";
    if !chunk.windows(DSR.len()).any(|w| w == DSR) {
        return std::borrow::Cow::Borrowed(chunk);
    }
    let _ = lock(&session.writer).write_all(b"\x1b[1;1R");
    let mut out = Vec::with_capacity(chunk.len());
    let mut i = 0;
    while i < chunk.len() {
        if chunk[i..].starts_with(DSR) {
            i += DSR.len();
        } else {
            out.push(chunk[i]);
            i += 1;
        }
    }
    std::borrow::Cow::Owned(out)
}

/// Credit-gated output pump. Blocks while the credit window is spent; resumes
/// on `ack`. Stops on EOF (child exit) or the session stop signal.
fn reader_loop(mut reader: Box<dyn Read + Send>, session: &Session, sink: &Arc<Mutex<EventSink>>) {
    let mut carry = Utf8Carry::new();
    let mut buf = vec![0u8; TERMINAL_READ_CHUNK];
    loop {
        if session.stopped.load(Ordering::SeqCst) {
            break;
        }
        {
            let mut credit = lock(&session.credit);
            while !credit.can_send() && !session.stopped.load(Ordering::SeqCst) {
                credit = session.credit_cv.wait(credit).unwrap_or_else(|e| e.into_inner());
            }
        }
        if session.stopped.load(Ordering::SeqCst) {
            break;
        }
        match reader.read(&mut buf) {
            Ok(0) => break,
            Ok(n) => {
                let chunk = answer_conpty_queries(session, &buf[..n]);
                let text = carry.push(&chunk);
                if !text.is_empty() {
                    let bytes = u64::try_from(text.len()).unwrap_or(u64::MAX);
                    lock(&session.credit).record_sent(bytes);
                    (lock(sink))(SessionEvent::Output(text));
                }
            }
            Err(_) => break,
        }
    }
    let tail = carry.finish();
    if !tail.is_empty() {
        let bytes = u64::try_from(tail.len()).unwrap_or(u64::MAX);
        lock(&session.credit).record_sent(bytes);
        (lock(sink))(SessionEvent::Output(tail));
    }
}

/// Poll the overlay pin; emit only status changes. Wakes promptly on stop.
fn pin_loop(mut monitor: PinMonitor, session: &Session, sink: &Arc<Mutex<EventSink>>) {
    loop {
        {
            let guard = lock(&session.stop_mutex);
            let _ = session.stop_cv.wait_timeout_while(guard, PIN_POLL_INTERVAL, |_| {
                !session.stopped.load(Ordering::SeqCst)
            });
        }
        if session.stopped.load(Ordering::SeqCst) {
            break;
        }
        if let Some(status) = monitor.poll() {
            *lock(&session.pin) = status.clone();
            (lock(sink))(SessionEvent::Pin(status));
        }
    }
}

/// Wait for the shell to exit, then (in order) stop the reader/pin threads,
/// remove the overlay (MUST 5), deliver `Exit`, and finalize the session.
fn waiter_loop(
    mut child: Box<dyn Child + Send + Sync>,
    session: &Session,
    sink: &Arc<Mutex<EventSink>>,
    shared: &Shared,
    session_id: &str,
    threads: (std::thread::JoinHandle<()>, Option<std::thread::JoinHandle<()>>),
) {
    let (reader_handle, pin_handle) = threads;
    let code = child.wait().ok().map(|status| status.exit_code());

    // Signal the reader + pin threads to stop and wake them.
    session.stopped.store(true, Ordering::SeqCst);
    session.credit_cv.notify_all();
    {
        let _guard = lock(&session.stop_mutex);
        session.stop_cv.notify_all();
    }
    // Drop the master so a blocked reader sees EOF (Windows ConPTY closes the
    // output pipe only when the pseudoconsole is closed).
    *lock(&session.master) = None;
    // Join the reader (flush all output) and the pin poller BEFORE removing the
    // overlay, so a normal exit never reports `Lost(OverlayRemoved)`.
    let _ = reader_handle.join();
    if let Some(handle) = pin_handle {
        let _ = handle.join();
    }
    if let Some(file) = lock(&session.overlay).take() {
        let _ = file.remove();
    }
    (lock(sink))(SessionEvent::Exit { code });

    {
        let mut state = lock(&shared.state);
        state.sessions.remove(session_id);
        state.exited.insert(session_id.to_owned());
    }
    *lock(&session.exit_done) = true;
    session.exit_cv.notify_all();
}
