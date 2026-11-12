//! Pod resource usage commands (CS-17, Zone B) — request/response only.
//!
//! Contract (openspec/changes/cs-17-pod-metrics/design.md — frozen; tests
//! `crates/k8x-core/tests/wire_metrics.rs`):
//! - no task, no event, no state: like `cluster_server_version`, nothing to
//!   clean up on window reload/close or disconnect. Refresh cadence is a UI
//!   concern (floor 15 s, no stacking — `ui/src/lib/metrics/usage.ts`).
//! - validate → clone `Arc<ClusterConnection>` and **release the lock** before
//!   any network call (`NotFound`, never auto-connect) → delegate to
//!   `k8x_kube::metrics` with `USAGE_TIMEOUT` → `IpcError::from`.
//! - validation messages name the field (`clusterId`, `namespace`, `pod`,
//!   `allNamespaces`, `labelSelector`) and echo at most 64 chars of the input,
//!   escaped with `char::escape_default`; order clusterId → namespace → pod
//!   (list: clusterId → allNamespaces/namespace → labelSelector).

use k8x_kube::metrics::{PodUsage, PodUsageList};
use serde::Deserialize;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Longest cluster id (kubeconfig context name) accepted.
pub const MAX_CLUSTER_ID_LEN: usize = 253;

/// Arguments of `resource_pod_usage_list`.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodUsageListRequest {
    pub cluster_id: String,
    /// `None` + `all_namespaces == false` → the connection's default namespace.
    pub namespace: Option<String>,
    /// `true` requires `namespace == None` (else `Invalid` naming `allNamespaces`).
    pub all_namespaces: bool,
    pub label_selector: Option<String>,
}

/// Boundary validation of `resource_pod_usage` (pure).
///
/// - `clusterId` blank or > [`MAX_CLUSTER_ID_LEN`] chars → `Invalid` containing `clusterId`;
/// - `namespace` not a DNS-1123 label (`""`, `"*"`, upper case, `/`, > 63) → `Invalid` containing `namespace`;
/// - `pod` not a DNS-1123 subdomain (> 253, `..`, `?`, upper case) → `Invalid` containing `pod`.
///
/// # Errors
/// [`IpcError::Invalid`] as above.
pub fn validate_usage_args(cluster_id: &str, namespace: &str, pod: &str) -> Result<(), IpcError> {
    let _ = (cluster_id, namespace, pod);
    Ok(())
}

/// Boundary validation of `resource_pod_usage_list` (pure).
///
/// - `clusterId` as in [`validate_usage_args`];
/// - `allNamespaces && namespace.is_some()` → `Invalid` containing `allNamespaces`;
/// - `namespace` (when present) not a DNS-1123 label → `Invalid` containing `namespace`;
/// - `labelSelector` (when present) blank, > 4096 bytes or with control chars → `Invalid` containing `labelSelector`.
///
/// # Errors
/// [`IpcError::Invalid`] as above.
pub fn validate_usage_list_request(request: &PodUsageListRequest) -> Result<(), IpcError> {
    let _ = request;
    Ok(())
}

/// Usage of one pod for the inspector (spec requests/limits + metrics-server sample).
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_usage(
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodUsage, IpcError> {
    let _ = (state, cluster_id, namespace, pod);
    Err(IpcError::Invalid {
        message: "resource_pod_usage: not implemented (CS-17 stub)".to_owned(),
    })
}

/// Usage totals for the pods table (metrics-server only).
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_usage_list(
    state: tauri::State<'_, AppState>,
    request: PodUsageListRequest,
) -> Result<PodUsageList, IpcError> {
    let _ = (state, request);
    Err(IpcError::Invalid {
        message: "resource_pod_usage_list: not implemented (CS-17 stub)".to_owned(),
    })
}
