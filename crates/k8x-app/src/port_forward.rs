//! Port-forward IPC (CS-11-1, Zone B): forward `127.0.0.1:<local>` to a pod
//! port over the window's connected cluster. Frozen contract:
//! openspec/changes/cs-11-port-forward/design.md §3.3 — wire shapes pinned by
//! `crates/k8x-kube/tests/port_forward_session.rs`.
//!
//! Rules (implementer):
//! - `request.validate()` FIRST (before any lock or network);
//! - the connection is `state.connections[clusterId]` (cloned `Arc`, lock
//!   released before any await) — never a new client, never kubeconfig
//!   `current-context`, never a `kubectl` child; not connected ⇒
//!   `IpcError::NotFound`;
//! - `PortForwardManager` (in `AppState.port_forwards`) owns listeners, caps,
//!   counters and window ownership; this file is glue only (no test target);
//! - after `start` returns, re-check `Arc::ptr_eq` of
//!   `state.connections[clusterId]`; a replaced/removed connection ⇒ stop the
//!   forward and fail (CS-10b M1 pattern);
//! - window reload/destroy ⇒ [`stop_window_port_forwards`];
//!   `cluster_disconnect` and reconnect-replace ⇒ [`stop_cluster_port_forwards`];
//! - NOT reachable from agents (A1 allowlist gate before CS-19/CS-20);
//! - tracing: ids, ports and counts only — never forwarded bytes, URL, tokens
//!   or the kubelet error text.

use k8x_kube::port_forward_session::{PortForwardEvent, PortForwardInfo, PortForwardStartRequest};

use crate::ipc_error::IpcError;
use crate::state::AppState;

fn not_implemented() -> IpcError {
    IpcError::Invalid {
        message: "port-forward not implemented".to_owned(),
    }
}

/// Start forwarding `127.0.0.1:<localPort>` (0 = any free port) to
/// `<pod>:<remotePort>`. Returns the live snapshot (bound port included).
///
/// # Errors
/// [`IpcError::Invalid`] (validation / cap / local port unavailable),
/// [`IpcError::NotFound`] (cluster not connected), [`IpcError::K8s`] (pod not
/// found / not running, RBAC `pods/portforward`, timeout — sanitized).
#[tauri::command]
#[specta::specta]
pub async fn port_forward_start(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: PortForwardStartRequest,
    on_event: tauri::ipc::Channel<PortForwardEvent>,
) -> Result<PortForwardInfo, IpcError> {
    let _ = (window, state, request, on_event);
    Err(not_implemented())
}

/// Stop one forward of this window. Idempotent for an ended forward.
///
/// # Errors
/// [`IpcError::Invalid`] on an unknown or foreign id.
#[tauri::command]
#[specta::specta]
pub async fn port_forward_stop(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    forward_id: String,
) -> Result<(), IpcError> {
    let _ = (window, state, forward_id);
    Err(not_implemented())
}

/// Live forwards of THIS window (counters included), in start order.
///
/// # Errors
/// Never in practice (kept fallible for the IPC convention).
#[tauri::command]
#[specta::specta]
pub async fn port_forward_list(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<PortForwardInfo>, IpcError> {
    let _ = (window, state);
    Err(not_implemented())
}

/// Stop every forward of a reloaded/destroyed window (hooked in `lib.rs`).
pub async fn stop_window_port_forwards(app: &tauri::AppHandle, label: &str) {
    let _ = (app, label);
}

/// Stop every forward of a disconnected/replaced cluster (hooked in
/// `commands.rs` next to `stop_cluster_pod_execs`).
pub async fn stop_cluster_port_forwards(state: &AppState, cluster_id: &str) {
    let _ = (state, cluster_id);
}
