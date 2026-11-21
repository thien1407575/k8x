//! Workload / Service / Ingress topology IPC (CS-33 slice 33-2a, Zone B).
//! Glue only: logic lives in `k8x_kube::topology` (tested there — this crate
//! has no tests). Design: openspec/changes/cs-33-helm-topology/design.md §4.
//!
//! Rules:
//! - validate FIRST ([`validate_topology_request`]), then `resolve_cluster(`
//!   BEFORE any connection lookup (CS-23 F1);
//! - clone the `Arc<ClusterConnection>`, release the lock before any await;
//! - read-only: capped namespaced LIST GETs, no watch, no polling;
//! - the graph carries ids / kinds / names / layers / health only — never
//!   label values or spec fields;
//! - tracing: counts only.

use std::sync::Arc;
use std::time::Duration;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::MAX_CLUSTER_ID_CHARS;
use k8x_kube::resources::validate_namespace;
use k8x_kube::topology::{TopologyResult, TopologyRoot, topology_for};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Budget of ONE list request (the nine lists run concurrently).
pub const TOPOLOGY_TIMEOUT: Duration = Duration::from_secs(10);

/// Boundary check of the untrusted arguments (before any lock / network):
/// `clusterId` non-blank ≤ [`MAX_CLUSTER_ID_CHARS`], then `namespace`
/// (DNS-1123 label). The root's name is validated by `topology_for` before
/// its first request.
///
/// # Errors
/// [`IpcError::Invalid`] naming the first invalid field.
pub fn validate_topology_request(cluster_id: &str, namespace: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`clusterId` must not be empty — connect a cluster and retry".to_owned(),
        });
    }
    if cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(IpcError::Invalid {
            message: format!(
                "`clusterId` is too long (max {MAX_CLUSTER_ID_CHARS} chars) — use a valid context name"
            ),
        });
    }
    validate_namespace(namespace).map_err(IpcError::from)
}

/// The connected subgraph around `root` in one namespace of the window's
/// cluster; kinds the user may not list go to `unavailable`.
///
/// # Errors
/// [`IpcError::Invalid`] (validation, unknown root), [`IpcError::NotFound`]
/// (cluster not connected), [`IpcError::K8s`] (the root's own kind cannot be
/// listed: `Forbidden` for RBAC, otherwise `root kind unavailable`).
#[tauri::command]
#[specta::specta]
pub async fn topology_get(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    root: TopologyRoot,
) -> Result<TopologyResult, IpcError> {
    validate_topology_request(&cluster_id, &namespace)?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let result = topology_for(&conn, &namespace, &root, TOPOLOGY_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        cluster = %cluster_id,
        namespace = %namespace,
        nodes = result.topology.nodes.len(),
        edges = result.topology.edges.len(),
        truncated = result.topology.truncated,
        unavailable = result.unavailable.len(),
        "topology built"
    );
    Ok(result)
}

/// Clone the live connection's `Arc` and release the lock before any await.
/// Never auto-connects.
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
