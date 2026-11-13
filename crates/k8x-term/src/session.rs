//! Terminal session manager (CS-10a, design.md §3.2).
//!
//! One session = one pty running the user's shell with the pinned overlay
//! kubeconfig first in `KUBECONFIG`. Threads per session: reader (credit-gated
//! output → [`SessionEvent::Output`]), waiter (shell exit → remove overlay →
//! [`SessionEvent::Exit`]), pin poller ([`crate::pin::PinMonitor`]).
//! The overlay is removed ONLY after the shell process exited (MUST 5).
//! Nothing here logs terminal output or overlay content (MUST 9).
//!
//! STUB (`[red]` commit): placeholder bodies; signatures/constants frozen.

use std::ffi::OsString;
use std::path::PathBuf;
use std::time::Duration;

use k8x_core::K8xError;
use k8x_kube::kubeconfig::overlay::OverlayStore;
use kube::config::Kubeconfig;

use crate::pin::PinStatus;
use crate::shell::{PtySize, ShellCommand};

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

const NOT_IMPLEMENTED: &str = "terminal not implemented (CS-10a stub)";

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

/// Owns the overlay store and all live sessions of the process.
#[derive(Debug)]
pub struct SessionManager {
    store: OverlayStore,
}

impl SessionManager {
    /// New manager over a per-instance overlay store.
    pub fn new(store: OverlayStore) -> Self {
        Self { store }
    }

    /// Open one session (design.md §3.2 steps 1–5).
    ///
    /// # Errors
    /// Validation / overlay / spawn errors; never contain overlay content.
    pub fn open(
        &self,
        _kc: &Kubeconfig,
        _spec: OpenSpec,
        _sink: EventSink,
    ) -> Result<OpenedSession, K8xError> {
        let _ = self.store.instance_dir();
        Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
    }

    /// Write user input (≤ [`TERMINAL_MAX_WRITE_BYTES`]).
    ///
    /// # Errors
    /// Unknown id / too large / pty error.
    pub fn write(&self, _session_id: &str, _data: &[u8]) -> Result<(), K8xError> {
        Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
    }

    /// Resize the pty.
    ///
    /// # Errors
    /// Unknown id / pty error.
    pub fn resize(&self, _session_id: &str, _size: PtySize) -> Result<(), K8xError> {
        Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
    }

    /// Release output credit (clamped) and wake the reader.
    ///
    /// # Errors
    /// Unknown id.
    pub fn ack(&self, _session_id: &str, _bytes: u32) -> Result<(), K8xError> {
        Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
    }

    /// Kill the shell, wait ≤ [`CLOSE_EXIT_TIMEOUT`], THEN remove the overlay.
    ///
    /// # Errors
    /// Unknown id.
    pub fn close(&self, _session_id: &str) -> Result<(), K8xError> {
        Err(K8xError::IpcValidation(NOT_IMPLEMENTED.to_owned()))
    }

    /// Rust-only (tests/diagnostics) — never crosses IPC.
    pub fn overlay_path(&self, _session_id: &str) -> Option<PathBuf> {
        None
    }

    /// Current pin status of a session.
    pub fn pin_status(&self, _session_id: &str) -> Option<PinStatus> {
        None
    }

    /// Number of live sessions.
    pub fn len(&self) -> usize {
        0
    }

    /// No live session.
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
