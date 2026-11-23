//! CS-34-5a — Service endpoints IPC command (Zone B). Domain logic and wire
//! shapes live in `k8x_kube::service_endpoints` (tested there — this crate has
//! no test target, tauri#14580); this file is glue only.
//!
//! Same prologue as `resource_pod_environment`: validate `clusterId` first,
//! `window::resolve_cluster` (the binding is the authority), then the existing
//! connection (never a new client, never auto-connect, DECISIONS #34).
//! Read-only; nothing is logged.

use std::sync::Arc;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::MAX_CLUSTER_ID_CHARS;
use k8x_kube::service_endpoints::{SERVICE_ENDPOINTS_TIMEOUT, ServiceEndpoints};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Endpoints of one Service (EndpointSlices, capped).
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected), [`IpcError::K8s`] (non-401/403 API error, too large, timeout).
/// A refused LIST (401/403) is the `forbidden` variant, not an error.
#[tauri::command]
#[specta::specta]
pub async fn resource_service_endpoints(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    service: String,
) -> Result<ServiceEndpoints, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::service_endpoints::get_service_endpoints(&conn, &namespace, &service, SERVICE_ENDPOINTS_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// `clusterId` is an opaque context name: non-blank and bounded in chars.
fn validate_cluster_id(cluster_id: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() || cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(IpcError::Invalid {
            message: "`clusterId` must be non-blank and at most 253 characters".to_owned(),
        });
    }
    Ok(())
}

/// Clone the connection `Arc` and release the lock before any network call.
async fn connected(
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
) -> Result<Arc<ClusterConnection>, IpcError> {
    state
        .connections
        .lock()
        .await
        .get(cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(cluster_id),
        })
}
