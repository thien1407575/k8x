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

use k8x_term::pod_exec::{PodExecEvent, PodExecHandle, PodExecOpenRequest};

use crate::ipc_error::IpcError;
use crate::state::AppState;

fn not_implemented() -> IpcError {
    IpcError::Invalid {
        message: "pod exec not implemented".to_owned(),
    }
}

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
    // CS-10b stub — implementer replaces.
    let _ = (window, state, request, on_event);
    Err(not_implemented())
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
    let _ = (window, state, session_id, data);
    Err(not_implemented())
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
    let _ = (window, state, session_id, cols, rows);
    Err(not_implemented())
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
    let _ = (window, state, session_id, bytes);
    Err(not_implemented())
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
    let _ = (window, state, session_id);
    Err(not_implemented())
}

/// Close every exec session of a reloaded/destroyed window (hooked in `lib.rs`).
pub async fn stop_window_pod_execs(app: &tauri::AppHandle, label: &str) {
    // CS-10b stub — implementer replaces (`state.pod_execs.close_window`).
    let _ = (app, label);
}

/// Close every exec session of a disconnected/replaced cluster (hooked in
/// `commands.rs` next to `stop_cluster_logs`).
pub async fn stop_cluster_pod_execs(state: &AppState, cluster_id: &str) {
    // CS-10b stub — implementer replaces (`state.pod_execs.close_cluster`).
    let _ = (state, cluster_id);
}
