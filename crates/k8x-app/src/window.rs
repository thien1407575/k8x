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
//! - `windows` is a leaf lock (NIT-1): never held while acquiring another
//!   lock. Callers may hold `pending_connects`/`connections` around these
//!   helpers, but the guard is always dropped before any session-registry
//!   lock or `.await`.

use k8x_core::window::{BindOutcome, CloseKind, Released, WindowError, is_valid_window_label};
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
#[must_use = "a rebind's `previous` cluster needs session cleanup + orphan teardown"]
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

/// Release a closing/reloading window's registration + binding (CS-23-2b,
/// called by `lifecycle::on_window_closed` AFTER the window's sessions are
/// stopped). `Destroyed` unregisters; `Reload` keeps the registration but
/// unbinds (fail-closed, OQ-2).
///
/// Infallible by design (review-23-1 (d)): an unknown label or a poisoned
/// registry lock yields `Released::default()` — the lifecycle hook must run
/// every step, and an unavailable registry never licenses a teardown.
pub fn release_window(state: &AppState, window_label: &str, kind: CloseKind) -> Released {
    let locked = state.windows.lock().map_err(|_| LOCK_POISONED);
    let Ok(mut windows) = locked else {
        return Released::default();
    };
    windows.release_for_close(window_label, kind)
}

/// `true` when ANY window is still bound to `cluster` — the MAJOR-1 re-check
/// every teardown site runs under `pending_connects` before removing the
/// connection (bindings change only under that lock or via these sync
/// helpers, so the re-check is atomic with the teardown decision).
///
/// A poisoned lock reports `true` (fail-safe: keep the connection — an
/// unavailable registry must never license killing a shared connection).
pub fn cluster_is_bound(state: &AppState, cluster: &str) -> bool {
    let locked = state.windows.lock().map_err(|_| LOCK_POISONED);
    let Ok(windows) = locked else {
        return true;
    };
    !windows.windows_bound_to(cluster).is_empty()
}

/// The connected clusters `window_label` may see in `cluster_list` (MINOR-2):
/// at most its own binding, and only when that binding has a live connection
/// in `all`. A poisoned lock yields an empty list (fail-closed visibility).
pub fn visible_clusters(state: &AppState, window_label: &str, all: &[String]) -> Vec<String> {
    let locked = state.windows.lock().map_err(|_| LOCK_POISONED);
    let Ok(windows) = locked else {
        return Vec::new();
    };
    windows.visible_clusters(window_label, all)
}

/// `true` when `window_label` is STILL bound to exactly `cluster` — the
/// CS-23-2c MEDIUM-1 re-check every session start path folds into its
/// `Arc::ptr_eq` connection check (same critical section, same failure
/// branch). No error text: a `false` just fails the start closed.
///
/// A poisoned lock reports `false` (fail closed: no session may start when
/// the binding cannot be proven).
pub fn window_is_bound(state: &AppState, window_label: &str, cluster: &str) -> bool {
    let locked = state.windows.lock().map_err(|_| LOCK_POISONED);
    let Ok(windows) = locked else {
        return false;
    };
    windows.is_bound_to(window_label, cluster)
}

/// Record a webview page load for `window_label`; `true` when it is a RELOAD
/// (CS-23-2c LOW-2): the first load of a registered window keeps a pre-bound
/// binding (23-3 new-window flow), later loads run the fail-closed teardown.
///
/// A poisoned lock reports `true` (fail closed: run the reload teardown) and
/// an unknown label is treated as a reload (teardown of nothing is a no-op).
pub fn note_page_load_started(state: &AppState, window_label: &str) -> bool {
    let locked = state.windows.lock().map_err(|_| LOCK_POISONED);
    let Ok(mut windows) = locked else {
        return true;
    };
    windows.page_load_started(window_label)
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
