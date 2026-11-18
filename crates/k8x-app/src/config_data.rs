//! CS-24-1 — config-data IPC commands (Zone B). Domain logic and wire shapes
//! live in `k8x_kube::config_data` (tested there — this crate has no test
//! target, tauri#14580); this file is glue only.
//!
//! Rules (same prologue as `resource_object_view`):
//! - validate `clusterId` FIRST, before any lock or network;
//! - `window::resolve_cluster` (CS-23 F1): the binding is the authority, the
//!   client id is only a claim; the connection is `state.connections[resolved]`
//!   — never a new client, never auto-connect (DECISIONS #34);
//! - namespace/name validation happens in the domain layer (zero requests on
//!   failure);
//! - k8s 403/404 cross IPC through the shared 1-1 `IpcError::from` mapping as
//!   `kind:"k8s"` (design.md "Error mapping") — never the connection-level
//!   `notFound` kind;
//! - read-only; no tracing of bodies or values. A Secret value never crosses
//!   IPC here: the list/ref DTOs carry no value field by construction.

use std::sync::Arc;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::config_data::{
    CONFIG_DATA_TIMEOUT, ConfigMapData, POD_CONFIG_REFS_TIMEOUT, PodConfigRefs, SecretKeys,
};
use k8x_kube::manifest::MAX_CLUSTER_ID_CHARS;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// ConfigMap `data` values (sanitized, capped) + `binaryData` key sizes.
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected), [`IpcError::K8s`] (RBAC `get`, not found, too large, timeout).
#[tauri::command]
#[specta::specta]
pub async fn resource_configmap_data(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    name: String,
) -> Result<ConfigMapData, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::config_data::get_configmap_data(&conn, &namespace, &name, CONFIG_DATA_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// Secret key names + decoded sizes (NEVER values; reveal is a separate,
/// audited per-key path).
///
/// # Errors
/// As [`resource_configmap_data`].
#[tauri::command]
#[specta::specta]
pub async fn resource_secret_keys(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    name: String,
) -> Result<SecretKeys, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::config_data::get_secret_keys(&conn, &namespace, &name, CONFIG_DATA_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// Env / envFrom / volume ConfigMap+Secret refs of one pod, resolved in the
/// pod's namespace: ConfigMap env values resolved, every Secret env ref
/// masked, envFrom/volumes key lists only.
///
/// # Errors
/// As [`resource_configmap_data`]; a referenced object's 403/404 is a row
/// variant inside the DTO, not an error.
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_config_refs(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodConfigRefs, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::config_data::get_pod_config_refs(&conn, &namespace, &pod, POD_CONFIG_REFS_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

// ---------------------------------------------------------------------------
// Private helpers (same shape as object_view.rs)
// ---------------------------------------------------------------------------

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
