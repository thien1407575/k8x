//! CS-34-4a — pod environment IPC command (Zone B). Domain logic and wire
//! shapes live in `k8x_kube::pod_env` (tested there — this crate has no test
//! target, tauri#14580); this file is glue only.
//!
//! Same prologue as `resource_pod_config_refs`: validate `clusterId` first,
//! `window::resolve_cluster` (the binding is the authority), then the existing
//! connection (never a new client, never auto-connect, DECISIONS #34). k8s
//! errors cross IPC through `IpcError::from`. Read-only; nothing is logged. A
//! Secret value never crosses IPC: `EnvValue::Masked` carries length only.

use std::sync::Arc;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::MAX_CLUSTER_ID_CHARS;
use k8x_kube::pod_env::{POD_ENV_TIMEOUT, PodEnvironment};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Effective environment of one pod (values resolved, Secrets masked).
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected), [`IpcError::K8s`] (RBAC `get` on the pod, not found, too large,
/// timeout). A referenced object's 401/403/404 is a row variant, not an error.
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_environment(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodEnvironment, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::pod_env::get_pod_environment(&conn, &namespace, &pod, POD_ENV_TIMEOUT)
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
