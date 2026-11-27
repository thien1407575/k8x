//! Terminal IPC (CS-10a, Zone B): local interactive shell pinned to the
//! window's context through the credential-free overlay kubeconfig
//! (DECISIONS #35). Frozen contract: openspec/changes/cs-10a-local-shell/
//! design.md §3.3 — wire shapes pinned by `crates/k8x-term/tests/wire_terminal.rs`.
//!
//! Rules (implementer): the request carries `contextName` + `namespace` +
//! size ONLY; the program is chosen in Rust (`terminal_shell`: the Windows
//! shell setting via `windows_shell_from_process`, else `default_shell()`
//! — CS-H10); the user's
//! kubeconfig is read in Rust (`Kubeconfig::read()` in `spawn_blocking`);
//! `KUBECONFIG` is read with `std::env::var_os` only (never `set_var`);
//! sessions are bound to `window.label()` (other window ⇒ `notFound`);
//! terminal output / overlay content are never logged; overlay path only at
//! `debug`. Window reload/destroy ⇒ `stop_window_terminals`.

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Mutex, MutexGuard};

use k8x_config::settings::WindowsShell;
use k8x_core::K8xError;
use k8x_kube::kubeconfig::overlay::{
    KUBECONFIG_SEPARATOR, OverlayDirEnv, OverlayStore, default_kubeconfig_path, secure_overlay_base,
    sweep_dead_instances, validate_overlay_context_name, validate_overlay_namespace,
};
use k8x_term::integration::dir::{ScriptStore, sweep_dead_script_instances};
use k8x_term::integration::nonce::OsRandom;
use k8x_term::session::{
    EventSink, OpenSpec, SessionEvent, SessionManager, TERMINAL_MAX_WRITE_BYTES,
    TERMINAL_SESSIONS_PER_WINDOW_CAP,
};
use k8x_term::shell::{PtySize, ShellCommand, WindowsShellKind, default_shell, windows_shell_from_process};
use k8x_term::wire::{TerminalEvent, TerminalHandle, TerminalOpenRequest, to_wire};
use tauri::Manager as _;

use crate::ipc_error::IpcError;
use crate::logs::MAX_SESSION_ID_LEN;
use crate::state::AppState;

/// Ownership record of one terminal session: the window it belongs to and
/// whether the shell is still running. Exited sessions keep their record so
/// `terminal_close` stays idempotent; they no longer count against the cap.
struct SessionOwner {
    window_label: String,
    /// Resolved cluster id the shell is pinned to (CS-37: close-by-context).
    context: String,
    live: bool,
}

/// Per-process terminal runtime, created lazily on the first `terminal_open`
/// (design §3.3): the overlay-backed session manager plus the session→window
/// map. The map lock is only held for quick bookkeeping — never across pty
/// work. Shape is internal — never crosses IPC.
pub struct TerminalRuntime {
    manager: Arc<SessionManager>,
    sessions: Mutex<HashMap<String, SessionOwner>>,
}

/// The shell for a new terminal, chosen in Rust only (MUST 2): on Windows
/// the `terminal.windowsShell` setting (CS-H10 D3), elsewhere
/// [`default_shell`]. Resolution errors are static (no paths).
async fn terminal_shell(state: &AppState) -> Result<ShellCommand, IpcError> {
    if !cfg!(windows) {
        return default_shell().map_err(IpcError::from);
    }
    let kind = match crate::settings::windows_shell_setting(&state.settings).await {
        WindowsShell::Powershell => WindowsShellKind::PowerShell,
        WindowsShell::Cmd => WindowsShellKind::Cmd,
        WindowsShell::GitBash => WindowsShellKind::GitBash,
    };
    windows_shell_from_process(kind).map_err(IpcError::from)
}

/// Open a local shell pinned to `request.contextName` (+ namespace).
///
/// # Errors
/// [`IpcError::Invalid`] on validation / cap; [`IpcError::Config`] when the
/// kubeconfig or the overlay directory cannot be used.
#[tauri::command]
#[specta::specta]
pub async fn terminal_open(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: TerminalOpenRequest,
    on_event: tauri::ipc::Channel<TerminalEvent>,
) -> Result<TerminalHandle, IpcError> {
    // --- boundary validation (untrusted; before any lock/spawn/file access) ---
    validate_overlay_context_name(&request.context_name).map_err(IpcError::from)?;
    if let Some(ns) = &request.namespace {
        validate_overlay_namespace(ns).map_err(IpcError::from)?;
    }
    let size = PtySize::new(request.cols, request.rows).map_err(IpcError::from)?;
    let window_label = window.label().to_owned();

    // CS-23 F1: the client's `contextName` is only a CLAIM — it must equal
    // this window's binding BEFORE anything reaches the kubeconfig overlay.
    // The resolved binding (never the raw claim) pins the shell's context.
    let context = crate::window::resolve_cluster(&state, &window, &request.context_name)?;
    crate::safe_cluster::require_writable(&state, &context)?;
    // CS-37: remembered so a later flag-on can close this shell by context.
    let owner_context = context.clone();

    let runtime = get_or_init_runtime(&state).await?;

    // Per-window cap (fast path; re-checked after open for the concurrent race).
    if live_count(&runtime, &window_label) >= TERMINAL_SESSIONS_PER_WINDOW_CAP {
        return Err(cap_error());
    }

    // The user's KUBECONFIG is read read-only (never `set_var` — MUST 6). CS-36:
    // `user_kubeconfig` is filled in the blocking task below from
    // `terminal_extra_files()` (base files + trusted, available extra files).
    let spec = OpenSpec {
        context,
        namespace: request.namespace.clone(),
        size,
        shell: terminal_shell(&state).await?,
        user_kubeconfig: None,
        default_kubeconfig: default_kubeconfig_path(),
    };

    // The sink maps session events to the wire (seq starts at 1). It runs on
    // the session threads and must never block them: a failed send self-heals
    // on a detached thread (closing inline would deadlock the waiter, which
    // delivers `Exit` through this same sink).
    let id_slot: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let sink = {
        let manager = Arc::clone(&runtime.manager);
        let runtime = Arc::clone(&runtime);
        let id_slot = Arc::clone(&id_slot);
        let mut seq: u32 = 0;
        Box::new(move |event: SessionEvent| {
            let is_exit = matches!(event, SessionEvent::Exit { .. });
            seq = seq.saturating_add(1);
            let sent = on_event.send(to_wire(seq, event));
            let known_id = lock(&id_slot).clone();
            if is_exit
                && let Some(id) = &known_id
                && let Some(owner) = lock(&runtime.sessions).get_mut(id)
            {
                // Keep the record (close stays idempotent) but free the cap slot.
                owner.live = false;
            }
            if sent.is_err()
                && let Some(id) = known_id
            {
                // The webview is gone; the window hooks normally close the
                // session — self-heal off-thread in case they do not run.
                let manager = Arc::clone(&manager);
                let _ = std::thread::spawn(move || {
                    let _ = manager.close(&id);
                });
            }
        }) as EventSink
    };

    // Blocking work off the async runtime: read the user's merged kubeconfig,
    // then spawn the shell (design §3.3). CS-30: the fail-closed detection
    // entry draws a nonce from the OS source; on RNG failure (or any other
    // integration refusal) the session opens plain — no chips, no error.
    // Errors never carry file content.
    // CS-36: the sources are re-read for every open (no cached merge). The
    // kubeconfig for the overlay is `connectable(context)` only; what it
    // returns is never reported.
    let merged = crate::kubeconfig_sources::load_merged_fresh(&state.settings).await?;
    let manager = Arc::clone(&runtime.manager);
    let opened = tauri::async_runtime::spawn_blocking(move || -> Result<_, IpcError> {
        let mut spec = spec;
        let env = std::env::var_os("KUBECONFIG");
        let loaded = k8x_term::kubeconfig_load::load_merged_user_kubeconfig(
            &merged,
            &spec.context,
            env.as_deref(),
            spec.default_kubeconfig.as_deref(),
            KUBECONFIG_SEPARATOR,
        )
        .map_err(|err| IpcError::Config {
            path: err.path,
            message: err.message,
        })?;
        drop(merged);
        spec.user_kubeconfig = loaded.terminal.value;
        manager
            .open_with_detection(&loaded.kubeconfig, spec, &mut OsRandom, sink)
            .map_err(IpcError::from)
    })
    .await;
    let opened = match opened {
        Ok(result) => result?,
        Err(_) => return Err(task_failed()),
    };
    let (opened, detection) = opened;
    let session_id = opened.session_id.clone();

    // Record ownership; re-check the cap (two opens may have raced). Insert
    // first, then publish the id, then re-check liveness so a shell that exits
    // during open never leaks a cap slot (the sink may have missed the id).
    let over_cap = {
        let mut sessions = lock(&runtime.sessions);
        let live = sessions
            .values()
            .filter(|o| o.window_label == window_label && o.live)
            .count();
        if live >= TERMINAL_SESSIONS_PER_WINDOW_CAP {
            true
        } else {
            sessions.insert(
                session_id.clone(),
                SessionOwner {
                    window_label: window_label.clone(),
                    context: owner_context.clone(),
                    live: true,
                },
            );
            false
        }
    };
    if over_cap {
        let manager = Arc::clone(&runtime.manager);
        let id = session_id.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || manager.close(&id)).await;
        return Err(cap_error());
    }
    // CS-37 review 37-2 M-2: the cluster may have been flagged safe while the
    // shell was spawning (the flag-on teardown could not see this session
    // yet). Re-check AFTER registration: either the teardown saw the owner
    // above, or this sees the new flag. On refusal close and return it.
    if let Err(refusal) = crate::safe_cluster::recheck_writable_after_register(&state, &owner_context) {
        lock(&runtime.sessions).remove(&session_id);
        let manager = Arc::clone(&runtime.manager);
        let id = session_id.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || manager.close(&id)).await;
        return Err(refusal);
    }
    *lock(&id_slot) = Some(session_id.clone());
    if runtime.manager.pin_status(&session_id).is_none()
        && let Some(owner) = lock(&runtime.sessions).get_mut(&session_id)
    {
        owner.live = false;
    }

    tracing::debug!(
        session_id = %session_id,
        window = %window_label,
        live = runtime.manager.len(),
        detection = ?detection,
        "terminal session opened"
    );
    if let Some(path) = runtime.manager.overlay_path(&session_id) {
        tracing::debug!(session_id = %session_id, path = %path.display(), "terminal overlay path");
    }
    Ok(TerminalHandle {
        session_id,
        pin: opened.pin,
    })
}

/// Send user input (UTF-8 from xterm `onData`) to the shell.
///
/// # Errors
/// [`IpcError::Invalid`] (too large / bad id) or [`IpcError::NotFound`].
#[tauri::command]
#[specta::specta]
pub async fn terminal_write(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    let runtime = current_runtime(&state)
        .await
        .ok_or_else(|| not_found(&session_id))?;
    ensure_owner(&runtime, &session_id, window.label(), true)?;
    if data.len() > TERMINAL_MAX_WRITE_BYTES {
        return Err(IpcError::Invalid {
            message: format!(
                "`data` exceeds the maximum write size ({TERMINAL_MAX_WRITE_BYTES} bytes) — send smaller chunks"
            ),
        });
    }
    let manager = Arc::clone(&runtime.manager);
    let result =
        tauri::async_runtime::spawn_blocking(move || manager.write(&session_id, data.as_bytes())).await;
    match result {
        Ok(inner) => inner.map_err(IpcError::from),
        Err(_) => Err(task_failed()),
    }
}

/// Resize the pty.
///
/// # Errors
/// [`IpcError::Invalid`] (size out of range) or [`IpcError::NotFound`].
#[tauri::command]
#[specta::specta]
pub async fn terminal_resize(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    let size = PtySize::new(cols, rows).map_err(IpcError::from)?;
    let runtime = current_runtime(&state)
        .await
        .ok_or_else(|| not_found(&session_id))?;
    ensure_owner(&runtime, &session_id, window.label(), true)?;
    let manager = Arc::clone(&runtime.manager);
    let result = tauri::async_runtime::spawn_blocking(move || manager.resize(&session_id, size)).await;
    match result {
        Ok(inner) => inner.map_err(IpcError::from),
        Err(_) => Err(task_failed()),
    }
}

/// Release output credit (`bytes` of consumed `output` events).
///
/// # Errors
/// [`IpcError::Invalid`] on a bad id.
#[tauri::command]
#[specta::specta]
pub async fn terminal_ack(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    bytes: u32,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    let runtime = current_runtime(&state)
        .await
        .ok_or_else(|| not_found(&session_id))?;
    ensure_owner(&runtime, &session_id, window.label(), true)?;
    // Quick bookkeeping (credit mutex + condvar wake) — no blocking pty work.
    runtime.manager.ack(&session_id, bytes).map_err(IpcError::from)
}

/// Stop the session: kill the shell, wait for exit, THEN remove the overlay.
/// Idempotent.
///
/// # Errors
/// [`IpcError::Invalid`] on a bad id.
#[tauri::command]
#[specta::specta]
pub async fn terminal_close(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    let runtime = current_runtime(&state)
        .await
        .ok_or_else(|| not_found(&session_id))?;
    // Exited sessions stay closeable (idempotent); foreign windows never are.
    ensure_owner(&runtime, &session_id, window.label(), false)?;
    let manager = Arc::clone(&runtime.manager);
    let id = session_id.clone();
    let result = tauri::async_runtime::spawn_blocking(move || manager.close(&id)).await;
    match result {
        Ok(inner) => {
            lock(&runtime.sessions).remove(&session_id);
            tracing::debug!(session_id = %session_id, "terminal session closed");
            inner.map_err(IpcError::from)
        }
        Err(_) => Err(task_failed()),
    }
}

/// Close every terminal of a reloaded/destroyed window (hooked in `lib.rs`).
/// No final event (the page is gone). Idempotent.
pub async fn stop_window_terminals(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let Some(runtime) = state.terminals.lock().await.clone() else {
        return;
    };
    let ids: Vec<String> = {
        let mut sessions = lock(&runtime.sessions);
        let ids = sessions
            .iter()
            .filter(|(_, owner)| owner.window_label == label)
            .map(|(id, _)| id.clone())
            .collect();
        sessions.retain(|_, owner| owner.window_label != label);
        ids
    };
    if ids.is_empty() {
        return;
    }
    tracing::debug!(window = label, sessions = ids.len(), "stopping window terminals");
    let manager = Arc::clone(&runtime.manager);
    // close waits for the shell to exit (≤ CLOSE_EXIT_TIMEOUT each) — keep it
    // off the async runtime; the overlays are removed only after exit (MUST 5).
    let _ = tauri::async_runtime::spawn_blocking(move || {
        for id in ids {
            let _ = manager.close(&id);
        }
    })
    .await;
}

/// CS-37 D-6: close every terminal pinned to `context` (any window) when the
/// cluster becomes safe. Idempotent; never logs names above `debug`.
pub async fn stop_cluster_terminals(state: &AppState, context: &str) {
    let Some(runtime) = state.terminals.lock().await.clone() else {
        return;
    };
    let ids: Vec<String> = {
        let mut sessions = lock(&runtime.sessions);
        let ids = sessions
            .iter()
            .filter(|(_, owner)| owner.context == context)
            .map(|(id, _)| id.clone())
            .collect();
        sessions.retain(|_, owner| owner.context != context);
        ids
    };
    if ids.is_empty() {
        return;
    }
    tracing::debug!(sessions = ids.len(), "stopping safe-cluster terminals");
    let manager = Arc::clone(&runtime.manager);
    let _ = tauri::async_runtime::spawn_blocking(move || {
        for id in ids {
            let _ = manager.close(&id);
        }
    })
    .await;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/// The current runtime, if any terminal was ever opened in this process.
async fn current_runtime(state: &tauri::State<'_, AppState>) -> Option<Arc<TerminalRuntime>> {
    state.terminals.lock().await.clone()
}

/// Get the runtime, creating it on first use: sweep dead instances once, then
/// open this process's overlay store (design §3.3, Z2). The lock is held across
/// the init so the sweep + store open happen EXACTLY once per process even
/// under concurrent first opens. This is an async mutex: awaiting
/// `spawn_blocking` while holding it parks other openers, it does not block the
/// runtime. On failure nothing is cached, so a later open may retry.
async fn get_or_init_runtime(state: &tauri::State<'_, AppState>) -> Result<Arc<TerminalRuntime>, IpcError> {
    let mut guard = state.terminals.lock().await;
    if let Some(runtime) = guard.as_ref() {
        return Ok(Arc::clone(runtime));
    }
    let runtime = match tauri::async_runtime::spawn_blocking(init_runtime).await {
        Ok(Ok(runtime)) => Arc::new(runtime),
        Ok(Err(err)) => return Err(err),
        Err(_) => return Err(task_failed()),
    };
    *guard = Some(Arc::clone(&runtime));
    Ok(runtime)
}

/// Sweep dead overlays once, then open the per-instance store. Blocking —
/// runs in `spawn_blocking`. Paths only at `debug` (MUST 9).
///
/// Z1: the base comes ONLY from the verified `secure_overlay_base` (never
/// `overlay_base_dir` for I/O). `Ok(None)` is an error and any `Err` refuses to
/// open the terminal — there is no `/tmp`/temp-dir fallback. The SAME verified
/// `PathBuf` feeds both the sweep and the store open.
fn init_runtime() -> Result<TerminalRuntime, IpcError> {
    let base = match secure_overlay_base(&OverlayDirEnv::from_process(), true) {
        Ok(Some(base)) => base,
        Ok(None) => {
            return Err(IpcError::from(K8xError::config(
                "overlay",
                "no verified per-user overlay directory is available — cannot open a terminal",
            )));
        }
        Err(err) => return Err(IpcError::from(err)),
    };
    let report = sweep_dead_instances(&base).map_err(IpcError::from)?;
    tracing::debug!(
        removed_dirs = report.removed_dirs,
        removed_files = report.removed_files,
        skipped_live = report.skipped_live,
        "terminal overlay sweep"
    );
    let store = OverlayStore::open(&base).map_err(IpcError::from)?;
    tracing::debug!(path = %store.instance_dir().display(), "terminal overlay store opened");
    // CS-30 (Q14): the private script store is best-effort — any failure here
    // degrades to plain terminals (no integration, no chips), never an error.
    let manager = match init_script_store(&base) {
        Some(scripts) => SessionManager::with_scripts(store, scripts),
        None => SessionManager::new(store),
    };
    Ok(TerminalRuntime {
        manager: Arc::new(manager),
        sessions: Mutex::new(HashMap::new()),
    })
}

/// Sweep dead script instances once, then open this process's script store
/// under the verified overlay base (`<base>/scripts`). `None` on any failure
/// (fail closed: terminals still open, without shell integration). Paths only
/// at `debug`; never the nonce, never script content.
fn init_script_store(base: &Path) -> Option<ScriptStore> {
    let base = base.join("scripts");
    let report = sweep_dead_script_instances(&base).ok()?;
    tracing::debug!(
        removed_dirs = report.removed_dirs,
        skipped_live = report.skipped_live,
        "terminal script sweep"
    );
    let store = ScriptStore::open(&base).ok()?;
    tracing::debug!(path = %store.instance_dir().display(), "terminal script store opened");
    Some(store)
}

/// Live sessions of one window (cap unit; exited sessions do not count).
fn live_count(runtime: &TerminalRuntime, window_label: &str) -> usize {
    lock(&runtime.sessions)
        .values()
        .filter(|owner| owner.window_label == window_label && owner.live)
        .count()
}

/// Ownership check: the session must exist and belong to `window_label`
/// (foreign/unknown ⇒ `notFound`, never a cross-window handle). `require_live`
/// rejects exited sessions for write/resize/ack; close keeps them idempotent.
fn ensure_owner(
    runtime: &TerminalRuntime,
    session_id: &str,
    window_label: &str,
    require_live: bool,
) -> Result<(), IpcError> {
    let sessions = lock(&runtime.sessions);
    match sessions.get(session_id) {
        Some(owner) if owner.window_label == window_label && (!require_live || owner.live) => Ok(()),
        _ => Err(not_found(session_id)),
    }
}

/// Boundary check for the untrusted `sessionId` argument (same rules as logs).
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

fn not_found(session_id: &str) -> IpcError {
    IpcError::NotFound {
        message: format!("terminal session `{session_id}` not found in this window"),
    }
}

fn cap_error() -> IpcError {
    IpcError::Invalid {
        message: format!(
            "terminal limit reached ({TERMINAL_SESSIONS_PER_WINDOW_CAP} per window) — close a terminal and retry"
        ),
    }
}

fn task_failed() -> IpcError {
    IpcError::Invalid {
        message: "the terminal task failed unexpectedly — retry".to_owned(),
    }
}

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
