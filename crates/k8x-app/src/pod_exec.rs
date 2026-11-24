//! Pod exec IPC (CS-10b-1, Zone B): interactive `/bin/sh` (or explicitly
//! chosen `/bin/bash`) in a pod container over the window's connected
//! cluster. Frozen contract: openspec/changes/cs-10b-pod-exec/design.md §3.3
//! — wire shapes pinned by `crates/k8x-term/tests/pod_exec.rs`.
//!
//! Rules (implementer):
//! - `request.validate()` FIRST (before any lock or network);
//! - the connection is `state.connections[clusterId]` (cloned `Arc`, lock
//!   released before any await) — never a new client, never kubeconfig
//!   `current-context`; not connected ⇒ `IpcError::NotFound`;
//! - `PodExecManager` (in `AppState.pod_execs`) owns caps, credit, seq and
//!   window ownership; this file is glue only (no test target here);
//! - window reload/destroy ⇒ [`stop_window_pod_execs`]; `cluster_disconnect`
//!   and reconnect-replace ⇒ [`stop_cluster_pod_execs`];
//! - NOT reachable from agents: these commands are never exposed through
//!   MCP/ACP/app-control (A1 allowlist gate before CS-19/CS-20);
//! - tracing: ids + counts only — never stdin/stdout, URL or tokens.

use std::sync::{Arc, Mutex, MutexGuard};

use k8x_core::echo::not_connected_message;
use k8x_term::pod_exec::{KubeExecConnector, PodExecEvent, PodExecHandle, PodExecOpenRequest, PodExecOwner};
use k8x_term::shell::PtySize;
use tauri::Manager as _;

use crate::ipc_error::IpcError;
use crate::logs::MAX_SESSION_ID_LEN;
use crate::state::AppState;

/// Open an interactive exec session in a pod container.
///
/// # Errors
/// [`IpcError::Invalid`] (validation / cap), [`IpcError::NotFound`] (cluster
/// not connected), [`IpcError::K8s`] (RBAC `pods/exec`, pod not found,
/// timeout — sanitized).
#[tauri::command]
#[specta::specta]
pub async fn pod_exec_open(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: PodExecOpenRequest,
    on_event: tauri::ipc::Channel<PodExecEvent>,
) -> Result<PodExecHandle, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    let (target, size) = request.validate().map_err(IpcError::from)?;

    // CS-23 F1: resolve the claim against this window's binding BEFORE any
    // connection/session lookup; the session owner records the resolved id.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;

    // Cluster must already be connected (never auto-connect, never
    // current-context). Clone the Arc and release the lock before any await.
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;

    let window_label = window.label().to_owned();
    let manager = Arc::clone(&state.pod_execs);
    let connector = KubeExecConnector::new(Arc::clone(&conn));
    let owner = PodExecOwner {
        window_label: window_label.clone(),
        cluster_id: cluster_id.clone(),
    };

    // The sink forwards events to the webview Channel. It runs on the pump
    // task and must never block it: a failed send self-heals off-thread
    // (the manager's `close` is async and quick — abort + flags only).
    let id_slot: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));
    let sink = {
        let manager = Arc::clone(&manager);
        let id_slot = Arc::clone(&id_slot);
        let window_label = window_label.clone();
        Box::new(move |event: PodExecEvent| {
            if on_event.send(event).is_err()
                && let Some(id) = lock(&id_slot).clone()
            {
                // The webview is gone; the window hooks normally close the
                // session — self-heal in case they do not run.
                let manager = Arc::clone(&manager);
                let window_label = window_label.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = manager.close(&window_label, &id).await;
                });
            }
        }) as k8x_term::pod_exec::PodExecSink
    };

    let session_id = manager
        .open(&connector, owner, target, request.shell, size, sink)
        .await
        .map_err(IpcError::from)?;

    // Defence in depth (T2/T6): the cluster may have been disconnected or
    // replaced during the handshake, or the window rebound/unbound (CS-23-2c
    // MEDIUM-1). Never keep a shell on a stale connection or a dead binding;
    // the session is already registered, so close it on failure (OQ-2c-3).
    let still_current = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .is_some_and(|current| Arc::ptr_eq(current, &conn))
        && crate::window::window_is_bound(&state, &window_label, &cluster_id);
    if !still_current {
        let _ = manager.close(&window_label, &session_id).await;
        return Err(IpcError::Invalid {
            message: "pod exec session was closed while connecting — reconnect the cluster and retry"
                .to_owned(),
        });
    }
    // CS-37 review 37-2 M-2: the cluster may have been flagged safe during the
    // handshake. The session is registered now, so either the flag-on
    // teardown (`close_cluster`) saw it or this re-check sees the new flag.
    if let Err(refusal) = crate::safe_cluster::recheck_writable_after_register(&state, &cluster_id) {
        let _ = manager.close(&window_label, &session_id).await;
        return Err(refusal);
    }
    *lock(&id_slot) = Some(session_id.clone());

    tracing::debug!(
        session_id = %session_id,
        window = %window_label,
        cluster = %cluster_id,
        live = manager.len(),
        "pod exec session opened"
    );
    Ok(PodExecHandle { session_id })
}

/// Send user input (UTF-8 from xterm `onData`) to the remote tty.
///
/// # Errors
/// [`IpcError::Invalid`] (too large / unknown or foreign id / timeout).
#[tauri::command]
#[specta::specta]
pub async fn pod_exec_write(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    data: String,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    state
        .pod_execs
        .write(window.label(), &session_id, data.as_bytes())
        .await
        .map_err(IpcError::from)
}

/// Resize the remote tty.
///
/// # Errors
/// [`IpcError::Invalid`] (size out of range / unknown or foreign id).
#[tauri::command]
#[specta::specta]
pub async fn pod_exec_resize(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    cols: u16,
    rows: u16,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    let size = PtySize::new(cols, rows).map_err(IpcError::from)?;
    state
        .pod_execs
        .resize(window.label(), &session_id, size)
        .await
        .map_err(IpcError::from)
}

/// Release output credit (`bytes` of consumed `output` events).
///
/// # Errors
/// [`IpcError::Invalid`] on an unknown or foreign id.
#[tauri::command]
#[specta::specta]
pub async fn pod_exec_ack(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
    bytes: u32,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    // Quick bookkeeping (credit mutex + Notify wake) — no blocking work.
    state
        .pod_execs
        .ack(window.label(), &session_id, bytes)
        .map_err(IpcError::from)
}

/// Close the session (abort the stream). Idempotent for an exited session.
///
/// # Errors
/// [`IpcError::Invalid`] on an unknown or foreign id.
#[tauri::command]
#[specta::specta]
pub async fn pod_exec_close(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    session_id: String,
) -> Result<(), IpcError> {
    validate_session_id(&session_id)?;
    state
        .pod_execs
        .close(window.label(), &session_id)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(session_id = %session_id, window = %window.label(), "pod exec session closed");
    Ok(())
}

/// Close every exec session of a reloaded/destroyed window (hooked in `lib.rs`).
/// No final event (the page is gone). Idempotent.
pub async fn stop_window_pod_execs(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let closed = state.pod_execs.close_window(label).await;
    if closed > 0 {
        tracing::debug!(window = label, sessions = closed, "stopped window pod execs");
    }
}

/// Close every exec session of a disconnected/replaced cluster (hooked in
/// `commands.rs` next to `stop_cluster_logs`).
pub async fn stop_cluster_pod_execs(state: &AppState, cluster_id: &str) {
    let closed = state.pod_execs.close_cluster(cluster_id).await;
    if closed > 0 {
        tracing::debug!(
            cluster = cluster_id,
            sessions = closed,
            "stopped cluster pod execs"
        );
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

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}
