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
use std::sync::mpsc::{Receiver, RecvTimeoutError, channel};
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

use crate::integration::dir::{ScriptDir, ScriptStore};
use crate::integration::nonce::{OsRandom, RandomError, RandomSource, generate_nonce};
use crate::integration::pump::{DetectionPump, PumpItem};
use crate::integration::{Injection, ShellKind, build_injection, shell_kind};
use crate::osc::NonceError;
use crate::pin::{NotAppliedReason, PinMonitor, PinStatus};
use crate::shell::{PtySize, ShellCommand, base_command, build_command, is_wsl_program};
use crate::utf8::Utf8Carry;
use crate::wire::DetectedIntent;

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
/// Grace after the polite kill on close before the hard kill is used.
const CLOSE_GRACE: Duration = Duration::from_secs(2);
/// Max wait for the reader thread after the shell exited. A detached job that
/// keeps the pty slave open can leave the reader blocked in `read`; it is then
/// abandoned (it stays silent — see `Session::finalized`).
const READER_JOIN_TIMEOUT: Duration = Duration::from_millis(1500);
/// Poll period of the exit waiter.
const WAIT_POLL: Duration = Duration::from_millis(20);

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
    /// CS-30: output of a detected navigation command starts (trusted mark).
    Detected {
        id: u32,
        intent: DetectedIntent,
    },
    /// CS-30: the detected command finished.
    CommandFinished {
        id: u32,
        exit_code: Option<i32>,
    },
}

/// CS-30 (G1 M2): per-session detection options. The nonce is PRIVATE; there
/// is no `Serialize`/specta, and `Debug` never prints it.
#[derive(Clone)]
pub struct DetectOptions {
    nonce: String,
}

impl std::fmt::Debug for DetectOptions {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DetectOptions").finish_non_exhaustive()
    }
}

impl DetectOptions {
    /// Fresh nonce from the OS source (G1 M3).
    ///
    /// # Errors
    /// [`RandomError`] — fail closed: the caller opens a plain session.
    pub fn random() -> Result<Self, RandomError> {
        Self::from_source(&mut OsRandom)
    }

    /// Fresh nonce from an injected source (tests).
    ///
    /// # Errors
    /// [`RandomError`] when the source fails.
    pub fn from_source(source: &mut dyn RandomSource) -> Result<Self, RandomError> {
        Ok(Self {
            nonce: generate_nonce(source)?,
        })
    }

    /// Accept a caller-supplied nonce (`[A-Za-z0-9]{16,64}`).
    ///
    /// # Errors
    /// [`NonceError`] when it is not valid.
    pub fn from_validated(nonce: &str) -> Result<Self, NonceError> {
        if !crate::osc::valid_nonce(nonce) {
            return Err(NonceError);
        }
        Ok(Self {
            nonce: nonce.to_owned(),
        })
    }

    /// The nonce, crate-private (G1 M2: never public, never serialized).
    pub(crate) fn nonce(&self) -> &str {
        &self.nonce
    }
}

/// Whether detection is running for an opened session (CS-30, fail closed).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DetectionState {
    /// Integration injected AND detector running.
    Active,
    /// No integration and no chips (RNG failure, unsupported shell, WSL,
    /// missing script store, user args conflict).
    Unavailable,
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
    /// Slots reserved by `open` calls that are still spawning (cap TOCTOU).
    reserved: usize,
}

/// A cap slot reserved under the state lock; released on drop unless
/// committed (so every failing `open` path frees it).
struct Reservation {
    shared: Arc<Shared>,
    active: bool,
}

impl Reservation {
    /// Insert the session and convert the reservation into a live entry.
    fn commit(mut self, id: &str, session: &Arc<Session>) {
        let mut state = lock(&self.shared.state);
        state.reserved = state.reserved.saturating_sub(1);
        state.sessions.insert(id.to_owned(), Arc::clone(session));
        self.active = false;
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        if self.active {
            let mut state = lock(&self.shared.state);
            state.reserved = state.reserved.saturating_sub(1);
        }
    }
}

/// One live session. Interior mutability lets the reader/waiter/pin threads and
/// the IPC commands share it. Never crosses IPC.
struct Session {
    overlay_path: Option<PathBuf>,
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    killer: Mutex<Box<dyn ChildKiller + Send + Sync>>,
    /// The child handle; the waiter polls it, `close` may hard-kill through it.
    child: Mutex<Option<Box<dyn Child + Send + Sync>>>,
    /// Set (under the `child` + `killer` locks) once the child was reaped, so
    /// no signal is ever sent to a possibly recycled PID.
    reaped: AtomicBool,
    /// Set (under the sink lock) when `Exit` is delivered or the open was
    /// aborted; a detached reader checks it and never emits afterwards.
    finalized: AtomicBool,
    credit: Mutex<CreditWindow>,
    credit_cv: Condvar,
    stopped: AtomicBool,
    pin: Mutex<PinStatus>,
    overlay: Mutex<Option<OverlayFile>>,
    /// CS-30: the session's private script dir; removed on exit (after the
    /// overlay, before `Exit`) and on an aborted open.
    script_dir: Mutex<Option<ScriptDir>>,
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
    /// CS-30: private script dir store; `None` ⇒ no shell integration.
    scripts: Option<ScriptStore>,
    shared: Arc<Shared>,
}

impl SessionManager {
    /// New manager over a per-instance overlay store.
    pub fn new(store: OverlayStore) -> Self {
        Self {
            store,
            scripts: None,
            shared: Arc::new(Shared::default()),
        }
    }

    /// CS-30: manager that can inject shell integration (private script dirs).
    pub fn with_scripts(store: OverlayStore, scripts: ScriptStore) -> Self {
        Self {
            store,
            scripts: Some(scripts),
            shared: Arc::new(Shared::default()),
        }
    }

    /// CS-30 `open` + integration for local shells + detector on the reader
    /// thread + output split at `C` (design §3.3, D7, D8, D10). The nonce is
    /// re-validated here (G1 M2, defence in depth); integration itself is
    /// best-effort and fail-closed (unsupported shell / WSL / conflicting user
    /// args / store failure ⇒ plain session, no chips).
    ///
    /// # Errors
    /// As [`SessionManager::open`]; a nonce that fails re-validation is
    /// rejected with static text (G1 M2).
    pub fn open_detected(
        &self,
        kc: &Kubeconfig,
        spec: OpenSpec,
        detect: DetectOptions,
        sink: EventSink,
    ) -> Result<OpenedSession, K8xError> {
        if !crate::osc::valid_nonce(detect.nonce()) {
            return Err(K8xError::config("<terminal>", "invalid detection nonce"));
        }
        let (opened, _state) = self.open_inner(kc, spec, Some(&detect), sink)?;
        Ok(opened)
    }

    /// CS-30 fail-closed entry (G1 M3): draw a nonce from `rng`; on RNG failure
    /// open a PLAIN session (no integration, no detector) and report
    /// [`DetectionState::Unavailable`].
    ///
    /// # Errors
    /// As [`SessionManager::open`].
    pub fn open_with_detection(
        &self,
        kc: &Kubeconfig,
        spec: OpenSpec,
        rng: &mut dyn RandomSource,
        sink: EventSink,
    ) -> Result<(OpenedSession, DetectionState), K8xError> {
        let detect = DetectOptions::from_source(rng).ok();
        self.open_inner(kc, spec, detect.as_ref(), sink)
    }

    /// Open one session (design.md §3.2 steps 1–5).
    ///
    /// # Errors
    /// Validation / overlay / spawn errors; never contain overlay content.
    pub fn open(&self, kc: &Kubeconfig, spec: OpenSpec, sink: EventSink) -> Result<OpenedSession, K8xError> {
        let (opened, _state) = self.open_inner(kc, spec, None, sink)?;
        Ok(opened)
    }

    /// Shared open path: `detect = Some` tries shell integration + the
    /// detection pump (fail closed to a plain session on any refusal).
    fn open_inner(
        &self,
        kc: &Kubeconfig,
        spec: OpenSpec,
        detect: Option<&DetectOptions>,
        sink: EventSink,
    ) -> Result<(OpenedSession, DetectionState), K8xError> {
        // Step 2: validate + build the overlay struct (no spawn on failure).
        let overlay = build_overlay(kc, &spec.context, spec.namespace.as_deref())?;
        let wsl = is_wsl_program(&spec.shell.program);

        // Step 1: cap check + slot reservation (same lock, so concurrent opens
        // cannot overshoot the cap) + a never-reused id.
        let (session_id, reservation) = {
            let mut state = lock(&self.shared.state);
            if state.sessions.len() + state.reserved >= TERMINAL_SESSIONS_CAP {
                return Err(K8xError::IpcValidation(
                    "terminal session limit reached — close a terminal and retry".to_owned(),
                ));
            }
            state.reserved += 1;
            state.next_id += 1;
            (
                format!("{TERMINAL_SESSION_ID_PREFIX}{}", state.next_id),
                Reservation {
                    shared: Arc::clone(&self.shared),
                    active: true,
                },
            )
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

        // CS-30 (D8): try shell integration AFTER the overlay exists and
        // BEFORE the spawn. Any refusal is silent: plain session, no chips.
        let integration = match detect {
            Some(detect) => self.try_integration(&spec, &session_id, detect.nonce()),
            None => None,
        };
        let detection = if integration.is_some() {
            DetectionState::Active
        } else {
            DetectionState::Unavailable
        };

        // Step 4: spawn the pty (clean up the overlay + script dir on failure).
        let (child, master, reader, writer) = match spawn_pty(
            &spec.shell,
            spec.size,
            kubeconfig_env.as_deref(),
            integration.as_ref().map(|(_, inj, _)| inj),
        ) {
            Ok(parts) => parts,
            Err(err) => {
                if let Some(file) = overlay_file {
                    let _ = file.remove();
                }
                if let Some((dir, _, _)) = integration {
                    let _ = dir.remove();
                }
                return Err(err);
            }
        };
        let (script_dir, pump) = match integration {
            Some((dir, _inj, pump)) => (Some(dir), Some(pump)),
            None => (None, None),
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
            child: Mutex::new(Some(child)),
            reaped: AtomicBool::new(false),
            finalized: AtomicBool::new(false),
            credit: Mutex::new(CreditWindow::new(u64::from(TERMINAL_CREDIT_WINDOW_BYTES))),
            credit_cv: Condvar::new(),
            stopped: AtomicBool::new(false),
            pin: Mutex::new(initial_pin.clone()),
            overlay: Mutex::new(overlay_file),
            script_dir: Mutex::new(script_dir),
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
        reservation.commit(&session_id, &session);

        // Step 5: reader + pin threads, then the waiter that joins them. A
        // failed thread start aborts the open: the child is killed and reaped
        // BEFORE its overlay is removed (never an orphan with a dead pin).
        let abort = |this: &Self| {
            this.abort_open(&session, &session_id);
            K8xError::config("<terminal>", "cannot start the terminal threads")
        };
        let (done_tx, done_rx) = channel::<()>();
        let reader_handle = {
            let session = Arc::clone(&session);
            let sink = Arc::clone(&sink);
            std::thread::Builder::new().spawn(move || {
                reader_loop(reader, &session, &sink, pump);
                let _ = done_tx.send(());
            })
        };
        let Ok(reader_handle) = reader_handle else {
            return Err(abort(self));
        };
        let pin_handle = if wsl {
            None
        } else {
            let path = overlay_path.unwrap_or_default();
            let monitor = PinMonitor::new(path, spec.context.clone(), pinned_namespace);
            let session = Arc::clone(&session);
            let sink = Arc::clone(&sink);
            match std::thread::Builder::new().spawn(move || pin_loop(monitor, &session, &sink)) {
                Ok(handle) => Some(handle),
                Err(_) => return Err(abort(self)),
            }
        };
        let waiter = {
            let session = Arc::clone(&session);
            let sink = Arc::clone(&sink);
            let shared = Arc::clone(&self.shared);
            let id = session_id.clone();
            std::thread::Builder::new().spawn(move || {
                waiter_loop(
                    &session,
                    &sink,
                    &shared,
                    &id,
                    (reader_handle, done_rx),
                    pin_handle,
                );
            })
        };
        if waiter.is_err() {
            return Err(abort(self));
        }

        Ok((
            OpenedSession {
                session_id,
                pin: initial_pin,
            },
            detection,
        ))
    }

    /// CS-30 (D8): build the integration for one session, or `None` (silent,
    /// fail closed): no script store, WSL launcher, unsupported shell,
    /// conflicting user args, or any write/validation failure. On failure the
    /// partially created session dir is removed again.
    fn try_integration(
        &self,
        spec: &OpenSpec,
        session_id: &str,
        nonce: &str,
    ) -> Option<(ScriptDir, Injection, DetectionPump)> {
        let scripts = self.scripts.as_ref()?;
        if is_wsl_program(&spec.shell.program) {
            return None;
        }
        let kind = shell_kind(&spec.shell.program)?;
        let dir = scripts.create_dir(session_id).ok()?;
        let user_zdotdir = if kind == ShellKind::Zsh {
            std::env::var_os("ZDOTDIR")
        } else {
            None
        };
        let injection = match build_injection(kind, &spec.shell.args, user_zdotdir.as_deref(), &dir, nonce) {
            Ok(injection) => injection,
            Err(_) => {
                let _ = dir.remove();
                return None;
            }
        };
        let pump = match DetectionPump::new(nonce) {
            Ok(pump) => pump,
            Err(_) => {
                let _ = dir.remove();
                return None;
            }
        };
        Some((dir, injection, pump))
    }

    /// Undo a spawned-but-not-started session: stop the threads, kill + reap
    /// the child, THEN remove the overlay and the map entry. `Exit` is never
    /// sent (the caller gets an error and no session id).
    fn abort_open(&self, session: &Arc<Session>, session_id: &str) {
        session.finalized.store(true, Ordering::SeqCst);
        session.stopped.store(true, Ordering::SeqCst);
        session.credit_cv.notify_all();
        {
            let _guard = lock(&session.stop_mutex);
            session.stop_cv.notify_all();
        }
        if let Some(mut child) = lock(&session.child).take() {
            let _ = child.kill();
            let _ = child.wait();
        }
        session.reaped.store(true, Ordering::SeqCst);
        *lock(&session.master) = None;
        if let Some(file) = lock(&session.overlay).take() {
            let _ = file.remove();
        }
        if let Some(dir) = lock(&session.script_dir).take() {
            let _ = dir.remove();
        }
        lock(&self.shared.state).sessions.remove(session_id);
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
        // Polite kill, skipped once the child was reaped (the PID may have been
        // recycled). `reaped` is set under the killer lock, so no race.
        {
            let mut killer = lock(&session.killer);
            if !session.reaped.load(Ordering::SeqCst) {
                let _ = killer.kill();
            }
        }
        let start = Instant::now();
        if !wait_exit(&session, start + CLOSE_GRACE) {
            // Still alive after the grace period: hard kill through the child
            // handle (SIGHUP then SIGKILL on Unix), again only if not reaped.
            let mut slot = lock(&session.child);
            if !session.reaped.load(Ordering::SeqCst)
                && let Some(child) = slot.as_mut()
            {
                let _ = child.kill();
            }
            drop(slot);
            wait_exit(&session, start + CLOSE_EXIT_TIMEOUT);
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

/// Wait until the session finalized or `deadline`; true when finalized.
fn wait_exit(session: &Session, deadline: Instant) -> bool {
    let mut done = lock(&session.exit_done);
    while !*done {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        done = session
            .exit_cv
            .wait_timeout(done, left)
            .unwrap_or_else(|e| e.into_inner())
            .0;
    }
    *done
}

/// Deliver one event unless the session is finalized. The check and the call
/// share the sink lock with the `Exit` delivery, so nothing follows `Exit`.
fn emit(session: &Session, sink: &Arc<Mutex<EventSink>>, event: SessionEvent) {
    let mut sink = lock(sink);
    if session.finalized.load(Ordering::SeqCst) {
        return;
    }
    (sink)(event);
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
/// unchanged; otherwise it is set on the builder only (MUST 6). With an
/// [`Injection`], its args REPLACE the user args (they already contain them,
/// unchanged and first) and its env entries are set on the builder only —
/// never `KUBECONFIG` (CS-30 D8). On Windows, a quoted `cmd.exe /C` command
/// line is re-tokenized first ([`windows_cmd_argv`]).
fn spawn_pty(
    shell: &ShellCommand,
    size: PtySize,
    kubeconfig_env: Option<&std::ffi::OsStr>,
    injection: Option<&Injection>,
) -> Result<PtyParts, K8xError> {
    let integrated;
    let shell = match injection {
        Some(injection) => {
            integrated = ShellCommand {
                program: shell.program.clone(),
                args: injection.args.clone(),
                cwd: shell.cwd.clone(),
            };
            &integrated
        }
        None => shell,
    };
    let cmd_compat;
    let shell = match if cfg!(windows) {
        windows_cmd_argv(shell)
    } else {
        None
    } {
        Some(fixed) => {
            cmd_compat = fixed;
            &cmd_compat
        }
        None => shell,
    };
    let mut builder = match kubeconfig_env {
        Some(env) => build_command(shell, env),
        None => base_command(shell),
    };
    if let Some(injection) = injection {
        for (key, value) in &injection.env {
            builder.env(key, value);
        }
    }
    let system = native_pty_system();
    let pair = system
        .openpty(raw_size(size))
        .map_err(|_| pty_err("cannot open a pseudo terminal"))?;
    // Take the reader + writer BEFORE spawning: a failure here must not leave
    // an already-running child behind.
    let reader = pair
        .master
        .try_clone_reader()
        .map_err(|_| pty_err("cannot clone the pty reader"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|_| pty_err("cannot take the pty writer"))?;
    let child = pair
        .slave
        .spawn_command(builder)
        .map_err(|_| pty_err("cannot spawn the shell"))?;
    // Release the slave's reference so dropping the master later closes the pty.
    drop(pair.slave);
    Ok((child, pair.master, reader, writer))
}

/// cmd.exe argv compatibility (Windows only). portable-pty quotes every argv
/// entry that contains spaces or quotes with MSVCRT rules (`\"` for an inner
/// quote); cmd.exe does not understand `\"`, so `cmd /C type "a b"` arrives as
/// `type \"a b\"` and fails. When the command tail after `/C`/`/K` contains
/// double quotes, split it quote-aware into tokens and emit each token as its
/// OWN argv entry: portable-pty then adds only clean OUTER quotes to tokens
/// with spaces (no inner quotes left to escape) and passes quote-free tokens
/// through verbatim. A quoted token without spaces keeps its literal meaning
/// by cmd-escaping (`^`) the metacharacters its quotes used to protect. A tail
/// without quotes — or non-UTF-8 args — is left exactly as it is.
fn windows_cmd_argv(shell: &ShellCommand) -> Option<ShellCommand> {
    let name = shell.program.file_name()?.to_str()?;
    if !name.eq_ignore_ascii_case("cmd.exe") {
        return None;
    }
    let switch = shell.args.iter().position(|a| {
        a.to_str()
            .is_some_and(|s| s.eq_ignore_ascii_case("/c") || s.eq_ignore_ascii_case("/k"))
    })?;
    let tail: Vec<&str> = shell.args[switch + 1..]
        .iter()
        .map(|a| a.to_str())
        .collect::<Option<Vec<_>>>()?;
    let joined = tail.join(" ");
    if !joined.contains('"') {
        return None;
    }
    // Quote-aware split; the quotes themselves are dropped (cmd would drop
    // them too) and each token remembers whether it was quoted.
    let mut tokens: Vec<(String, bool)> = Vec::new();
    let mut cur = String::new();
    let mut was_quoted = false;
    let mut in_quotes = false;
    for c in joined.chars() {
        match c {
            '"' => {
                in_quotes = !in_quotes;
                was_quoted = true;
            }
            ' ' | '\t' if !in_quotes => {
                if !cur.is_empty() || was_quoted {
                    tokens.push((std::mem::take(&mut cur), was_quoted));
                    was_quoted = false;
                }
            }
            _ => cur.push(c),
        }
    }
    if !cur.is_empty() || was_quoted {
        tokens.push((cur, was_quoted));
    }
    let mut args = shell.args[..=switch].to_vec();
    for (text, quoted) in tokens {
        let fixed = if text.contains([' ', '\t']) {
            // Whitespace: one argv entry; portable-pty's outer quotes are
            // clean (the token itself no longer holds any quote).
            text
        } else if quoted && text.contains(['&', '|', '<', '>', '^', '(', ')']) {
            // The quotes protected these metacharacters; keep them literal
            // with cmd's own escape character.
            let mut esc = String::with_capacity(text.len());
            for c in text.chars() {
                if matches!(c, '&' | '|' | '<' | '>' | '^' | '(' | ')') {
                    esc.push('^');
                }
                esc.push(c);
            }
            esc
        } else {
            text
        };
        args.push(OsString::from(fixed));
    }
    Some(ShellCommand {
        program: shell.program.clone(),
        args,
        cwd: shell.cwd.clone(),
    })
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
/// on `ack`. Stops on EOF (child exit) or the session stop signal. With a
/// [`DetectionPump`] (CS-30 D7/D10), the chunk is split at trusted `C` marks:
/// `Output` items keep the bytes byte-identical, `Detected` / `CommandFinished`
/// are emitted in order between them.
fn reader_loop(
    mut reader: Box<dyn Read + Send>,
    session: &Session,
    sink: &Arc<Mutex<EventSink>>,
    mut pump: Option<DetectionPump>,
) {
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
                match pump.as_mut() {
                    Some(pump) => {
                        for item in pump.feed(&chunk) {
                            match item {
                                PumpItem::Output(bytes) => {
                                    let text = carry.push(&bytes);
                                    if !text.is_empty() {
                                        let bytes = u64::try_from(text.len()).unwrap_or(u64::MAX);
                                        lock(&session.credit).record_sent(bytes);
                                        emit(session, sink, SessionEvent::Output(text));
                                    }
                                }
                                PumpItem::Detected { id, intent } => {
                                    emit(session, sink, SessionEvent::Detected { id, intent });
                                }
                                PumpItem::Finished { id, exit_code } => {
                                    emit(session, sink, SessionEvent::CommandFinished { id, exit_code });
                                }
                            }
                        }
                    }
                    None => {
                        let text = carry.push(&chunk);
                        if !text.is_empty() {
                            let bytes = u64::try_from(text.len()).unwrap_or(u64::MAX);
                            lock(&session.credit).record_sent(bytes);
                            emit(session, sink, SessionEvent::Output(text));
                        }
                    }
                }
            }
            Err(_) => break,
        }
    }
    let tail = carry.finish();
    if !tail.is_empty() {
        let bytes = u64::try_from(tail.len()).unwrap_or(u64::MAX);
        lock(&session.credit).record_sent(bytes);
        emit(session, sink, SessionEvent::Output(tail));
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
            emit(session, sink, SessionEvent::Pin(status));
        }
    }
}

/// Wait for the shell to exit, then (in order) stop the reader/pin threads,
/// remove the overlay (MUST 5), deliver `Exit`, and finalize the session.
///
/// The child is polled (`try_wait`) rather than waited on so `close` can still
/// reach it for the hard kill; the reap and the `reaped` flag are set under the
/// child + killer locks (no signal to a recycled PID). The reader is awaited
/// with a bound: a detached job holding the pty slave can keep `read` blocked
/// forever, which must not wedge the exit path.
fn waiter_loop(
    session: &Session,
    sink: &Arc<Mutex<EventSink>>,
    shared: &Shared,
    session_id: &str,
    reader: (std::thread::JoinHandle<()>, Receiver<()>),
    pin_handle: Option<std::thread::JoinHandle<()>>,
) {
    let (reader_handle, reader_done) = reader;
    let code = loop {
        {
            let mut slot = lock(&session.child);
            let _killer = lock(&session.killer);
            let outcome = match slot.as_mut() {
                Some(child) => match child.try_wait() {
                    Ok(Some(status)) => Some(Some(status.exit_code())),
                    Ok(None) => None,
                    Err(_) => Some(None),
                },
                None => Some(None),
            };
            if let Some(code) = outcome {
                session.reaped.store(true, Ordering::SeqCst);
                break code;
            }
        }
        std::thread::sleep(WAIT_POLL);
    };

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
    if let Some(handle) = pin_handle {
        let _ = handle.join();
    }
    // Wait (bounded) for the reader so a normal exit flushes all output before
    // the overlay goes away. On timeout the reader is abandoned: `finalized`
    // keeps it silent and it ends when the slave holder dies.
    match reader_done.recv_timeout(READER_JOIN_TIMEOUT) {
        Ok(()) | Err(RecvTimeoutError::Disconnected) => {
            let _ = reader_handle.join();
        }
        Err(RecvTimeoutError::Timeout) => drop(reader_handle),
    }
    if let Some(file) = lock(&session.overlay).take() {
        let _ = file.remove();
    }
    // CS-30 (M5): the private script dir goes away after the overlay and
    // BEFORE `Exit`, so the nonce file never outlives the session.
    if let Some(dir) = lock(&session.script_dir).take() {
        let _ = dir.remove();
    }
    {
        let mut sink = lock(sink);
        session.finalized.store(true, Ordering::SeqCst);
        (sink)(SessionEvent::Exit { code });
    }

    {
        let mut state = lock(&shared.state);
        state.sessions.remove(session_id);
        state.exited.insert(session_id.to_owned());
    }
    *lock(&session.exit_done) = true;
    session.exit_cv.notify_all();
}
