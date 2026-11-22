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

use k8x_core::window::{
    BindOutcome, CloseKind, OpenPlan, Released, WindowError, is_valid_window_label, popout_title,
    window_title,
};
use serde::Serialize;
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
    // CS-31 31-2 destroy-hook cleanup: a destroyed window loses its pop-out
    // flag and its pending seed slot. The layout mutex is taken inside the
    // layout.rs helper and dropped before the windows lock below (lock order
    // layout -> windows; this file never locks the layout mutex itself).
    // Reload keeps both: the window stays registered and remains a pop-out.
    if matches!(kind, CloseKind::Destroyed) {
        crate::layout::forget_window(state, window_label);
        crate::helm::forget_window_helm(state, window_label);
    }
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

/// Static message at the window cap (feature.md Q1 copy).
const WINDOW_LIMIT: &str = "Window limit reached (16). Close a window to open another.";

/// Initial size of a Rust-created window (same as `main` in tauri.conf.json).
const WINDOW_SIZE: (f64, f64) = (1280.0, 800.0);
const WINDOW_MIN_SIZE: (f64, f64) = (1100.0, 700.0);
/// Pop-out min inner size (CS-31 31-2, design.md §4 / OQ-13: 640x400).
const POPOUT_MIN_SIZE: (f64, f64) = (640.0, 400.0);

/// `window_open` result (CS-23-3). Deliberately carries NO label: labels are
/// Rust-internal and never handed to a webview (review-23-0 req 2).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct WindowOpened {
    pub focused_existing: bool,
}

/// Open a window for `cluster` or focus the one that already has it
/// (CS-23-3, OQ-8). `None` opens an empty window.
///
/// Async on purpose: building a `WebviewWindow` inside a sync command
/// deadlocks on Windows. The label comes from [`plan_window_open`] (Rust
/// allocation, cap enforced) and the URL is fixed to `index.html` — the
/// cluster never travels in the URL; the new window reads it once through
/// [`window_take_intent`] and then runs the normal `cluster_connect` flow.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (invalid cluster, window
/// limit, poisoned registry, build failure).
#[tauri::command]
#[specta::specta]
pub async fn window_open(app: tauri::AppHandle, cluster: Option<String>) -> Result<WindowOpened, IpcError> {
    use tauri::Manager as _;
    let state = app.state::<AppState>();
    let plan = plan_window_open(&state, cluster.as_deref())?;
    match plan {
        OpenPlan::FocusExisting(label) => {
            // A pending window may not have been built yet (between plan and
            // build of a concurrent open): nothing to focus, still no new one.
            if let Some(existing) = app.get_webview_window(&label) {
                existing.unminimize().map_err(|_| focus_failed())?;
                existing.show().map_err(|_| focus_failed())?;
                existing.set_focus().map_err(|_| focus_failed())?;
            }
            Ok(WindowOpened {
                focused_existing: true,
            })
        }
        OpenPlan::Create(label) => {
            if !is_valid_window_label(&label) {
                abort_window_open(&state, &label);
                return Err(invalid("window label is not valid"));
            }
            let built =
                tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App("index.html".into()))
                    .title(window_title(cluster.as_deref().unwrap_or("")))
                    .inner_size(WINDOW_SIZE.0, WINDOW_SIZE.1)
                    .min_inner_size(WINDOW_MIN_SIZE.0, WINDOW_MIN_SIZE.1)
                    .resizable(true)
                    .visible(true)
                    .build();
            if built.is_err() {
                abort_window_open(&state, &label);
                return Err(invalid("the window could not be created"));
            }
            Ok(WindowOpened {
                focused_existing: false,
            })
        }
    }
}

/// One-shot: the cluster this window was opened for by [`window_open`], then
/// cleared. Keyed by the CALLER's own Rust-assigned label (never a client
/// argument), so a window can only read its own intent. `None` for `main`,
/// an empty window, or any later call.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (invalid label, poisoned
/// registry).
#[tauri::command]
#[specta::specta]
pub async fn window_take_intent(window: tauri::WebviewWindow) -> Result<Option<String>, IpcError> {
    use tauri::Manager as _;
    let label = window.label();
    if !is_valid_window_label(label) {
        return Err(invalid("window label is not valid"));
    }
    let state = window.state::<AppState>();
    take_window_intent(&state, label)
}

/// `window_open` decision under ONE `windows` lock: focus target or a new
/// Rust-allocated label (+ one-shot intent). Sync; never held across await.
///
/// # Errors
/// [`IpcError::Invalid`] — static Q1 copy at the cap, otherwise static.
pub fn plan_window_open(state: &AppState, cluster: Option<&str>) -> Result<OpenPlan, IpcError> {
    let mut windows = state.windows.lock().map_err(|_| invalid(LOCK_POISONED))?;
    windows.plan_open(cluster).map_err(|err| match err {
        WindowError::TooManyWindows => invalid(WINDOW_LIMIT),
        WindowError::InvalidCluster => invalid("context is not valid"),
        other => window_error(other),
    })
}

/// Take `window_label`'s one-shot intent (see [`window_take_intent`]).
///
/// # Errors
/// [`IpcError::Invalid`] with a static message when the lock is poisoned.
pub fn take_window_intent(state: &AppState, window_label: &str) -> Result<Option<String>, IpcError> {
    let mut windows = state.windows.lock().map_err(|_| invalid(LOCK_POISONED))?;
    Ok(windows.take_intent(window_label))
}

/// Roll back a planned window whose build failed (frees the cap slot). A
/// poisoned lock leaves the slot taken (fail closed: no extra window).
pub fn abort_window_open(state: &AppState, window_label: &str) {
    let locked = state.windows.lock().map_err(|_| LOCK_POISONED);
    if let Ok(mut windows) = locked {
        windows.abort_open(window_label);
    }
}

// ---- CS-31 31-2 (IA-31-2-a, design.md §4.1): layout sync helpers ----------------
// The ONLY places that lock `windows` for the layout flow. Lock order:
// callers hold the layout mutex first (or not at all); this file never takes
// the layout mutex. Every helper is sync; a poisoned lock maps to a static
// error; no helper logs or echoes a cluster id / window label.

/// The cluster binding of `label`, or `None` when the window is unknown or
/// unbound (CS-31 31-2). The ONE exempt binding-read site in k8x-app: layout
/// commands act on the calling window only — no claim, no resolve. Read-only:
/// never binds, takes intents, plans or lists owners.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message when the lock is poisoned.
pub(crate) fn layout_binding(state: &AppState, label: &str) -> Result<Option<String>, IpcError> {
    let windows = state.windows.lock().map_err(|_| invalid(LOCK_POISONED))?;
    Ok(windows.cluster_of(label).map(str::to_owned))
}

/// Labels of every window bound to `cluster` (registration order) — the
/// owner-selection input for `layout_save` / `layout_redock`. Never resolves
/// a claim and never reads a single window's binding.
///
/// # Errors
/// [`IpcError::Invalid`] with a static message when the lock is poisoned.
pub(crate) fn bound_labels(state: &AppState, cluster: &str) -> Result<Vec<String>, IpcError> {
    let windows = state.windows.lock().map_err(|_| invalid(LOCK_POISONED))?;
    Ok(windows.windows_bound_to(cluster))
}

/// Pop-out plan under ONE `windows` lock (CS-31 31-2): the source must be
/// bound; allocates a fresh Rust label with the source's cluster as one-shot
/// intent. Never focuses an existing window.
///
/// # Errors
/// [`IpcError::Invalid`] — static Q1 copy at the cap, otherwise static.
pub(crate) fn plan_popout_window(state: &AppState, source_label: &str) -> Result<String, IpcError> {
    let mut windows = state.windows.lock().map_err(|_| invalid(LOCK_POISONED))?;
    windows.plan_popout(source_label).map_err(|err| match err {
        WindowError::TooManyWindows => invalid(WINDOW_LIMIT),
        other => window_error(other),
    })
}

/// Build the pop-out window (CS-31 31-2, second and last builder site).
/// Sync, called from the async `layout_pop_out` command: plan -> validate the
/// Rust-allocated label -> `stage(label)` (the caller marks the pop-out and
/// stores the seed under the layout lock BEFORE the webview exists) -> build
/// with the fixed `index.html` URL, filtered title and pop-out min size. A
/// failed stage or build frees the cap slot via `abort_window_open`; the
/// caller then rolls the staged layout state back. Returns nothing: the label
/// never reaches a webview (CS-23 invariant 1).
///
/// # Errors
/// [`IpcError::Invalid`] with a static message (plan refusal, invalid label,
/// stage refusal, build failure).
pub(crate) fn build_popout_window(
    app: &tauri::AppHandle,
    state: &AppState,
    source_label: &str,
    activity: &str,
    cluster: &str,
    stage: impl FnOnce(&str) -> Result<(), IpcError>,
) -> Result<(), IpcError> {
    let label = plan_popout_window(state, source_label)?;
    if !is_valid_window_label(&label) {
        abort_window_open(state, &label);
        return Err(invalid("window label is not valid"));
    }
    if let Err(err) = stage(&label) {
        abort_window_open(state, &label);
        return Err(err);
    }
    let built = tauri::WebviewWindowBuilder::new(app, &label, tauri::WebviewUrl::App("index.html".into()))
        .title(popout_title(activity, cluster))
        .min_inner_size(POPOUT_MIN_SIZE.0, POPOUT_MIN_SIZE.1)
        .resizable(true)
        .visible(true)
        .build();
    if built.is_err() {
        abort_window_open(state, &label);
        return Err(invalid("the window could not be created"));
    }
    Ok(())
}

fn focus_failed() -> IpcError {
    invalid("the existing window could not be focused")
}

fn invalid(message: &str) -> IpcError {
    IpcError::Invalid {
        message: message.to_owned(),
    }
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
