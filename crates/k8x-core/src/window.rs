//! Window registry + cluster binding (CS-23 slice 23-1, Zone B) — pure
//! bookkeeping, free of tauri/tokio so it is unit-testable here (k8x-app has
//! no test targets — tauri#14580).
//!
//! Contract (openspec/changes/cs-23-window-per-cluster/design.md — frozen):
//! - labels are assigned by Rust only: `main` or `cw-<n>` (n = canonical
//!   decimal >= 1, monotonic, **never reused** within a process);
//! - a window is bound to at most ONE cluster id; binding is the authority
//!   for every cluster-bound IPC command (DECISIONS #34, review F1) — a
//!   client-supplied cluster id is only an assertion checked by [`resolve`];
//! - releasing the last window of a cluster reports it as *orphaned* so the
//!   caller can disconnect; releasing one of several does not;
//! - errors are static (never echo a cluster id or label).
//!
//! STUB: bodies are placeholders; the implementer replaces them.
//!
//! [`resolve`]: WindowManager::resolve

/// Label of the first window (declared in `tauri.conf.json`, Zone A).
pub const MAIN_WINDOW_LABEL: &str = "main";
/// Prefix of every Rust-allocated extra window label.
pub const WINDOW_LABEL_PREFIX: &str = "cw-";
/// Hard cap of registered windows (the UI warns at `windows.maxParallel`).
pub const MAX_WINDOWS: usize = 16;
/// Maximum cluster id length accepted by [`WindowManager::bind`].
pub const MAX_BOUND_CLUSTER_ID_CHARS: usize = 253;

/// Static, name-free window errors.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum WindowError {
    #[error("window label is not valid")]
    InvalidLabel,
    #[error("cluster id is not valid")]
    InvalidCluster,
    #[error("window is not registered")]
    UnknownWindow,
    #[error("window is already registered")]
    AlreadyRegistered,
    #[error("too many windows are open")]
    TooManyWindows,
    #[error("this window is not connected to a cluster")]
    NotBound,
    #[error("this window is bound to a different cluster")]
    ClusterMismatch,
}

/// Result of [`WindowManager::bind`].
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct BindOutcome {
    /// Cluster this window was bound to before, only when it differs from the
    /// new one (`None` for a first bind or an idempotent re-bind).
    pub previous: Option<String>,
    /// `previous` has no other bound window left (caller may disconnect it).
    pub previous_orphaned: bool,
}

/// Result of [`WindowManager::unbind`] / [`WindowManager::remove_window`].
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub struct Released {
    /// Cluster the window was bound to (`None` if it was not bound).
    pub cluster: Option<String>,
    /// No other window is bound to `cluster` any more.
    pub cluster_orphaned: bool,
}

/// `true` for `main` and canonical `cw-<n>` (n in 1..=999_999_999).
#[must_use]
pub fn is_valid_window_label(_label: &str) -> bool {
    false
}

#[derive(Debug)]
pub struct WindowManager {
    #[allow(dead_code)] // stub
    max_windows: usize,
}

impl WindowManager {
    #[must_use]
    pub fn new(max_windows: usize) -> Self {
        Self { max_windows }
    }

    /// Register the `main` window (unbound).
    ///
    /// # Errors
    /// [`WindowError::AlreadyRegistered`], [`WindowError::TooManyWindows`].
    pub fn register_main(&mut self) -> Result<(), WindowError> {
        Err(WindowError::UnknownWindow)
    }

    /// Allocate + register the next `cw-<n>` label (unbound).
    ///
    /// # Errors
    /// [`WindowError::TooManyWindows`] at the cap (no number is consumed).
    pub fn allocate(&mut self) -> Result<String, WindowError> {
        Err(WindowError::UnknownWindow)
    }

    #[must_use]
    pub fn is_registered(&self, _window: &str) -> bool {
        false
    }

    #[must_use]
    pub fn len(&self) -> usize {
        0
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        true
    }

    /// Bind `window` to `cluster` atomically (replaces a previous binding).
    ///
    /// # Errors
    /// [`WindowError::UnknownWindow`], [`WindowError::InvalidCluster`]
    /// (empty, > [`MAX_BOUND_CLUSTER_ID_CHARS`] chars, or a control char).
    pub fn bind(&mut self, _window: &str, _cluster: &str) -> Result<BindOutcome, WindowError> {
        Err(WindowError::TooManyWindows)
    }

    /// Clear the binding; the window stays registered. Idempotent.
    ///
    /// # Errors
    /// [`WindowError::UnknownWindow`].
    pub fn unbind(&mut self, _window: &str) -> Result<Released, WindowError> {
        Err(WindowError::TooManyWindows)
    }

    /// Window destroyed: drop it (label never reused). Idempotent — an
    /// unknown label yields `Released::default()`.
    pub fn remove_window(&mut self, _window: &str) -> Released {
        Released::default()
    }

    #[must_use]
    pub fn cluster_of(&self, _window: &str) -> Option<&str> {
        None
    }

    /// Windows bound to `cluster`, in registration order.
    #[must_use]
    pub fn windows_bound_to(&self, _cluster: &str) -> Vec<String> {
        Vec::new()
    }

    /// First window (registration order) bound to `cluster` — focus target.
    #[must_use]
    pub fn window_for_cluster(&self, _cluster: &str) -> Option<String> {
        None
    }

    /// The cluster a command from `window` may act on. `claimed` is the
    /// client-supplied cluster id: it never selects, it must equal the
    /// binding (review F1).
    ///
    /// # Errors
    /// [`WindowError::UnknownWindow`], [`WindowError::NotBound`],
    /// [`WindowError::ClusterMismatch`].
    pub fn resolve(&self, _window: &str, _claimed: &str) -> Result<&str, WindowError> {
        Err(WindowError::TooManyWindows)
    }
}
