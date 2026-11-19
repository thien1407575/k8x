//! Workload operations IPC — rollout status / history (CS-22 slice 22-1,
//! Zone B). Frozen contract: openspec/changes/cs-22-workload-ops/design.md
//! §3.1/§3.5 — domain logic and wire shapes live in `k8x_kube::rollout`
//! (pinned by `crates/k8x-kube/tests/rollout.rs`; this crate has no test
//! target, tauri#14580). This file is glue only.
//!
//! Rules:
//! - validate FIRST (`target.validate()`), before any lock or network; the
//!   domain functions re-validate (namespace + supported kind) with zero
//!   requests on refusal;
//! - the connection is `state.connections[clusterId]` (cloned `Arc`, lock
//!   released before any await) — never a new client, never kubeconfig
//!   `current-context` (DECISIONS #29/#34); not connected ⇒ `IpcError::NotFound`;
//! - read-only: no tickets, no writes, no watch machinery (the UI polls
//!   `workload_rollout_status` while the panel is open);
//! - NOT reachable from agents (no MCP/ACP path in this change);
//! - tracing: cluster, GVR, namespace, name, phase / revision counts only —
//!   never bodies, condition messages, annotations or tokens.

use std::sync::Arc;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::ResourceRef;
use k8x_kube::rollout::{ROLLOUT_TIMEOUT, RolloutHistory, RolloutStatus};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Rollout status of one Deployment / StatefulSet / DaemonSet (ONE capped GET).
///
/// # Errors
/// [`IpcError::Invalid`] (validation, unsupported kind, cluster-scoped target),
/// [`IpcError::NotFound`] (cluster not connected), [`IpcError::K8s`] (RBAC
/// `get`, not found, too large, timeout).
#[tauri::command]
#[specta::specta]
pub async fn workload_rollout_status(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<RolloutStatus, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    target.validate().map_err(IpcError::from)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let status = k8x_kube::rollout::rollout_status(&conn, &target, ROLLOUT_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        cluster = %cluster_id,
        group = %target.group,
        version = %target.version,
        resource = %target.resource,
        namespace = target.namespace.as_deref().unwrap_or(""),
        name = %target.name,
        phase = ?status.phase,
        "rollout status read"
    );
    Ok(status)
}

/// Rollout history of one workload (ONE capped GET + ONE capped LIST of owned
/// ReplicaSets / ControllerRevisions; newest 50 revisions).
///
/// # Errors
/// As [`workload_rollout_status`] (RBAC verbs `get` + `list`).
#[tauri::command]
#[specta::specta]
pub async fn workload_rollout_history(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<RolloutHistory, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    target.validate().map_err(IpcError::from)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let history = k8x_kube::rollout::rollout_history(&conn, &target, ROLLOUT_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        cluster = %cluster_id,
        group = %target.group,
        version = %target.version,
        resource = %target.resource,
        namespace = target.namespace.as_deref().unwrap_or(""),
        name = %target.name,
        revisions = history.revisions.len(),
        truncated = history.truncated,
        "rollout history read"
    );
    Ok(history)
}

/// Clone the live connection's `Arc` and release the lock before any await
/// (a hung API server must not block other commands). Never auto-connects.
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
