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

use std::sync::Arc;

use k8x_core::echo::not_connected_message;
use k8x_kube::port_forward::{PortForwardTarget, resolve_service_target};
use k8x_kube::port_forward_session::{
    KubePortForwardConnector, PortForwardEvent, PortForwardInfo, PortForwardOwner, PortForwardSink,
    PortForwardStartRequest, ServiceOrigin, ServicePortForwardRequest,
};
use tauri::Manager as _;

use crate::ipc_error::IpcError;
use crate::logs::MAX_SESSION_ID_LEN;
use crate::state::AppState;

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
    // --- boundary validation (untrusted; before any lock/network) ---
    let (target, local_port) = request.validate().map_err(IpcError::from)?;

    // CS-23 F1: resolve the claim against this window's binding BEFORE any
    // connection/session lookup; the forward owner records the resolved id.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;

    // Cluster must already be connected (never auto-connect, never
    // current-context, never a kubectl child). Clone the Arc and release the
    // lock before any await.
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
    let manager = Arc::clone(&state.port_forwards);
    let connector = Arc::new(KubePortForwardConnector::new(Arc::clone(&conn)));
    let owner = PortForwardOwner {
        window_label: window_label.clone(),
        cluster_id: cluster_id.clone(),
    };
    // The sink ONLY forwards to the webview Channel (design §3.3); a failed
    // send is ignored — the window hooks clean up a gone page.
    let sink: PortForwardSink = Box::new(move |event| {
        let _ = on_event.send(event);
    });

    let info = manager
        .start(connector, owner, target, local_port, sink)
        .await
        .map_err(IpcError::from)?;

    // Defence in depth (T2/T7): the cluster may have been disconnected or
    // replaced during the preflight, or the window rebound/unbound (CS-23-2c
    // MEDIUM-1). Never keep a forward on a stale connection or a dead
    // binding; the forward is already registered, so stop it on failure
    // (OQ-2c-3, CS-10b M1 pattern).
    let still_current = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .is_some_and(|current| Arc::ptr_eq(current, &conn))
        && crate::window::window_is_bound(&state, &window_label, &cluster_id);
    if !still_current {
        let _ = manager.stop(&window_label, &info.forward_id).await;
        return Err(IpcError::Invalid {
            message: "port forward was closed while connecting — reconnect the cluster and retry".to_owned(),
        });
    }

    tracing::debug!(
        forward_id = %info.forward_id,
        window = %window_label,
        cluster = %cluster_id,
        local_port = info.local_port,
        remote_port = info.remote_port,
        live = manager.len(),
        "port forward started"
    );
    Ok(info)
}

/// CS-25: start forwarding `127.0.0.1:<localPort>` (0 = any free port) to a
/// ready pod behind a Service port. The pod is resolved once at start (no
/// re-pick). Same ownership, caps, events and re-check as [`port_forward_start`].
///
/// # Errors
/// [`IpcError::Invalid`] (validation, "No ready endpoints", non-TCP / undeclared
/// port, ExternalName / no selector, cap, local port unavailable),
/// [`IpcError::NotFound`] (cluster not connected), [`IpcError::K8s`] (sanitized).
#[tauri::command]
#[specta::specta]
pub async fn service_port_forward_start(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: ServicePortForwardRequest,
    on_event: tauri::ipc::Channel<PortForwardEvent>,
) -> Result<PortForwardInfo, IpcError> {
    request.validate().map_err(IpcError::from)?;

    // CS-23 F1 (review CS-25-1 HIGH): resolve the claim against this window's
    // binding BEFORE any connection lookup or Service read; every later use
    // (lookup, owner, re-check, tracing) takes the resolved id.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;

    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;

    let resolved = resolve_service_target(conn.client(), &request)
        .await
        .map_err(IpcError::from)?;
    let target = PortForwardTarget::new(&request.namespace, &resolved.pod, resolved.pod_port)
        .map_err(IpcError::from)?;

    let window_label = window.label().to_owned();
    let manager = Arc::clone(&state.port_forwards);
    let connector = Arc::new(KubePortForwardConnector::new(Arc::clone(&conn)));
    let owner = PortForwardOwner {
        window_label: window_label.clone(),
        cluster_id: cluster_id.clone(),
    };
    let sink: PortForwardSink = Box::new(move |event| {
        let _ = on_event.send(event);
    });
    let origin = ServiceOrigin {
        service: request.service.clone(),
        service_port: request.service_port,
    };

    let info = manager
        .start_service(connector, owner, target, request.local_port, origin, sink)
        .await
        .map_err(IpcError::from)?;

    // Same re-check as the pod path: stale connection (CS-10b M1) or a
    // window rebound/unbound during resolve + preflight (CS-23-2c MEDIUM-1).
    let still_current = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .is_some_and(|current| Arc::ptr_eq(current, &conn))
        && crate::window::window_is_bound(&state, &window_label, &cluster_id);
    if !still_current {
        let _ = manager.stop(&window_label, &info.forward_id).await;
        return Err(IpcError::Invalid {
            message: "port forward was closed while connecting — reconnect the cluster and retry".to_owned(),
        });
    }

    tracing::debug!(
        forward_id = %info.forward_id,
        window = %window_label,
        cluster = %cluster_id,
        local_port = info.local_port,
        remote_port = info.remote_port,
        service_port = request.service_port,
        live = manager.len(),
        "service port forward started"
    );
    Ok(info)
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
    validate_forward_id(&forward_id)?;
    state
        .port_forwards
        .stop(window.label(), &forward_id)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(forward_id = %forward_id, window = %window.label(), "port forward stopped");
    Ok(())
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
    Ok(state.port_forwards.list(window.label()))
}

/// Stop every forward of a reloaded/destroyed window (hooked in `lib.rs`).
/// No event (the page is gone). Idempotent.
pub async fn stop_window_port_forwards(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let closed = state.port_forwards.close_window(label).await;
    if closed > 0 {
        tracing::debug!(window = label, forwards = closed, "stopped window port forwards");
    }
}

/// Stop every forward of a disconnected/replaced cluster (hooked in
/// `commands.rs` next to `stop_cluster_pod_execs`). Each forward gets
/// `Ended{clusterDisconnected}` before this returns. Idempotent.
pub async fn stop_cluster_port_forwards(state: &AppState, cluster_id: &str) {
    let closed = state.port_forwards.close_cluster(cluster_id).await;
    if closed > 0 {
        tracing::debug!(
            cluster = cluster_id,
            forwards = closed,
            "stopped cluster port forwards"
        );
    }
}

/// Boundary check for the untrusted `forwardId` argument (same rules as the
/// other session ids: non-blank, ≤ [`MAX_SESSION_ID_LEN`]).
fn validate_forward_id(forward_id: &str) -> Result<(), IpcError> {
    if forward_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`forwardId` must not be empty — provide a value and retry".to_owned(),
        });
    }
    if forward_id.chars().count() > MAX_SESSION_ID_LEN {
        return Err(IpcError::Invalid {
            message: format!(
                "`forwardId` is too long (max {MAX_SESSION_ID_LEN} chars) — shorten the value and retry"
            ),
        });
    }
    Ok(())
}
