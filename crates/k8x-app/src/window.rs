//! Window binding helpers (CS-23 slice 23-2a, Zone B) — the ONLY place the
//! `AppState.windows` registry is locked (guard: `window_f1_guard.rs`).
//!
//! Rules (design.md 23-2a, review-23-1 (a)-(c), rulings OQ-2a-1..7):
//! - every helper is SYNC: the std `Mutex` guard is never held across an
//!   `.await`; a poisoned lock maps to a static [`IpcError`] (no unwrap);
//! - the cluster id is copied (`resolve_owned`) before the guard drops;
//! - `resolve_cluster` is the single resolve site: the client-supplied id is
//!   only a CLAIM that must equal the window's binding (F1, DECISIONS #34);
//!   errors are static — never echo a cluster id or window label;
//! - lock order: `pending_connects` -> `connections` -> `windows`, released
//!   before `watches`/`logs`/session registries.

use k8x_core::window::{BindOutcome, Released, WindowError, is_valid_window_label};
use tauri::WebviewWindow;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Static message for a poisoned registry lock (never echoes names).
const LOCK_POISONED: &str = "the window registry is unavailable — restart k8x";

/// The cluster a command from `window` may act on: the window's BINDING,
/// checked against the client's `claimed` id (which never selects).
///
/// # Errors
/// [`IpcError::Invalid`] with a static message when the label is not a
/// Rust-allocated window label, the window is unknown/unbound, the claim
/// names another cluster, or the registry lock is poisoned.
pub fn resolve_cluster(state: &AppState, window: &WebviewWindow, claimed: &str) -> Result<String, IpcError> {
    let label = window.label();
    if !is_valid_window_label(label) {
        return Err(IpcError::Invalid {
            message: "window label is not valid".to_owned(),
        });
    }
    let windows = state.windows.lock().map_err(|_| IpcError::Invalid {
        message: LOCK_POISONED.to_owned(),
    })?;
    // Owned copy: no `&str` borrowed from the manager outlives the guard.
    windows.resolve_owned(label, claimed).map_err(window_error)
}

/// Bind `window_label` to `cluster` (called by `cluster_connect` inside the
/// `pending_connects` commit section). Rebind outcome (`previous`) is handed
/// to slice 23-2b for old-cluster session cleanup.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (unknown window, invalid
/// cluster id, poisoned lock).
pub fn bind_window(state: &AppState, window_label: &str, cluster: &str) -> Result<BindOutcome, IpcError> {
    let mut windows = state.windows.lock().map_err(|_| IpcError::Invalid {
        message: LOCK_POISONED.to_owned(),
    })?;
    windows.bind(window_label, cluster).map_err(window_error)
}

/// `cluster_disconnect` decision in ONE lock (review 23-1 (c)): resolve the
/// claim against the binding, then unbind — atomically. A failed resolve
/// changes nothing; the caller tears the connection down only when
/// `Released::cluster_orphaned` (another window may still share it).
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (unknown/unbound window,
/// foreign cluster claim, poisoned lock).
pub fn disconnect_window(
    state: &AppState,
    window: &WebviewWindow,
    claimed: &str,
) -> Result<Released, IpcError> {
    let label = window.label();
    if !is_valid_window_label(label) {
        return Err(IpcError::Invalid {
            message: "window label is not valid".to_owned(),
        });
    }
    let mut windows = state.windows.lock().map_err(|_| IpcError::Invalid {
        message: LOCK_POISONED.to_owned(),
    })?;
    windows
        .release_for_disconnect(label, claimed)
        .map_err(window_error)
}

/// `true` when a window OTHER than `window_label` is bound to `cluster`:
/// `cluster_connect`'s reconnect branch must then skip the global teardown
/// (OQ-2a-5; full live-connection reuse is 23-2b / OQ-7).
///
/// # Errors
/// [`IpcError::Invalid`] with a static message when the lock is poisoned.
pub fn shares_cluster(state: &AppState, window_label: &str, cluster: &str) -> Result<bool, IpcError> {
    let windows = state.windows.lock().map_err(|_| IpcError::Invalid {
        message: LOCK_POISONED.to_owned(),
    })?;
    Ok(windows.shares_cluster(window_label, cluster))
}

/// Register the `main` window once at startup (`lib.rs` setup). Failure is a
/// static setup error — the app must not run without its window registry.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (already registered, cap
/// reached, poisoned lock).
pub fn register_main(state: &AppState) -> Result<(), IpcError> {
    let mut windows = state.windows.lock().map_err(|_| IpcError::Invalid {
        message: LOCK_POISONED.to_owned(),
    })?;
    windows.register_main().map_err(window_error)
}

/// Static IPC mapping of [`WindowError`] (OQ-2a-7): never echo a cluster id
/// or window label. `NotBound`/`UnknownWindow` read the same to the UI (the
/// window has no cluster); `ClusterMismatch` is the stale-tab case (UXR-1).
fn window_error(err: WindowError) -> IpcError {
    let message = match err {
        WindowError::NotBound | WindowError::UnknownWindow => "this window is not connected to a cluster",
        WindowError::ClusterMismatch => {
            "this tab belongs to another cluster — reopen it in the window for that cluster"
        }
        WindowError::InvalidLabel => "window label is not valid",
        WindowError::InvalidCluster | WindowError::AlreadyRegistered | WindowError::TooManyWindows => {
            "the window registry rejected the operation"
        }
    };
    IpcError::Invalid {
        message: message.to_owned(),
    }
}
