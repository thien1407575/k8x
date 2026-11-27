//! Workload operations IPC — rollout status / history (CS-22 slice 22-1),
//! the ops access matrix (CS-22 slice 22-2) and node drain (CS-22 slice
//! 22-3), Zone B. Frozen contract:
//! openspec/changes/cs-22-workload-ops/design.md §3.1/§3.3/§3.4/§3.5 — domain
//! logic and wire shapes live in `k8x_kube::rollout` / `k8x_kube::mutation` /
//! `k8x_kube::drain` (pinned by
//! `crates/k8x-kube/tests/{rollout,workload_ops,drain}.rs`; this crate has no
//! test target, tauri#14580). This file is glue only.
//!
//! Rules:
//! - validate FIRST (`target.validate()` / `request.validate()` / drain id),
//!   before any lock or network; the domain functions re-validate with zero
//!   requests on refusal;
//! - the connection is `state.connections[clusterId]` (cloned `Arc`, lock
//!   released before any await) — never a new client, never kubeconfig
//!   `current-context` (DECISIONS #29/#34); not connected ⇒ `IpcError::NotFound`;
//! - the rollout / access reads are read-only: no tickets, no writes, no watch
//!   machinery (the UI polls `workload_rollout_status` while the panel is
//!   open); drain uses `DrainSession` tickets + one `tauri::ipc::Channel` per
//!   execute (design D10/§3.5, never the event bus, no detached task);
//! - NOT reachable from agents (no MCP/ACP path in this change);
//! - tracing: cluster, GVR, namespace, name, phase / revision counts, drain
//!   ids / node / pod counts / outcome tokens only — never bodies, condition
//!   messages, annotations or tokens.

use std::sync::Arc;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::drain::{
    DRAIN_PREPARE_TIMEOUT, DrainEvent, DrainExecuteRequest, DrainPlan, DrainPrepareRequest, DrainSummary,
    MAX_DRAIN_ID_LEN,
};
use k8x_kube::manifest::{ManifestOwner, ResourceRef};
use k8x_kube::mutation::{ACCESS_TIMEOUT, OpsAccess};
use k8x_kube::rollout::{ROLLOUT_TIMEOUT, RolloutHistory, RolloutStatus};
use tauri::Manager as _;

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

/// RBAC access matrix of the workload / node operations (CS-22 slice 22-2,
/// design §3.3): `undo` (rollout kinds), `cordon` / `drain` (cluster-scoped
/// `v1/nodes`). Display-only SSAR preflight — fail-open `Unknown`, never an
/// error on review failure; the API server still enforces RBAC at execute.
/// Unlike the rollout reads, a node target legitimately has NO namespace, so
/// there is no namespace-required check here (the domain `ops_access` decides
/// applicability).
///
/// # Errors
/// [`IpcError::Invalid`] (invalid target), [`IpcError::NotFound`] (cluster not
/// connected). Review failures are reported as `Access::Unknown`, not errors.
#[tauri::command]
#[specta::specta]
pub async fn workload_ops_access(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<OpsAccess, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    target.validate().map_err(IpcError::from)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let access = k8x_kube::mutation::ops_access(&conn, &target, ACCESS_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        cluster = %cluster_id,
        group = %target.group,
        version = %target.version,
        resource = %target.resource,
        namespace = target.namespace.as_deref().unwrap_or(""),
        name = %target.name,
        undo = ?access.undo,
        cordon = ?access.cordon,
        drain = ?access.drain,
        "workload ops access read"
    );
    Ok(access)
}

/// Drain preview of one node (CS-22 slice 22-3, design §3.4): ONE capped node
/// GET + ONE capped pod LIST + dry-run cordon + one dry-run eviction per
/// evictable pod; issues a single-use drain ticket only when no pod is
/// blocked. The node is NOT cordoned by the preview.
///
/// # Errors
/// [`IpcError::Invalid`] (validation, too many pods, connection changed),
/// [`IpcError::NotFound`] (cluster not connected), [`IpcError::K8s`] (RBAC,
/// not found, too large, timeout).
#[tauri::command]
#[specta::specta]
pub async fn node_drain_prepare(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: DrainPrepareRequest,
) -> Result<DrainPlan, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    request.validate().map_err(IpcError::from)?;

    // CS-23 F1: resolve the claim against this window's binding BEFORE any
    // connection/ticket lookup; the ticket owner records the resolved id.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let window_label = window.label().to_owned();
    let owner = ManifestOwner {
        window_label: window_label.clone(),
        cluster_id: cluster_id.clone(),
    };
    let plan = state
        .drains
        .prepare(&conn, owner, &request, DRAIN_PREPARE_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    // Defence in depth (CS-12 §3.2, design D13): the cluster may have been
    // disconnected or replaced while the preview ran, or the window
    // rebound/unbound (CS-23-2c MEDIUM-1). A ticket reviewed against another
    // connection or a dead binding must never be usable — revoke it.
    let still_current = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .is_some_and(|current| Arc::ptr_eq(current, &conn))
        && crate::window::window_is_bound(&state, &window_label, &cluster_id);
    if !still_current {
        if let Some(drain_id) = &plan.drain_id {
            state.drains.revoke(drain_id);
        }
        return Err(IpcError::Invalid {
            message: "cluster connection changed — review again".to_owned(),
        });
    }
    // Ids / node / counts only — never pod bodies, messages or annotations.
    tracing::debug!(
        drain_id = plan.drain_id.as_deref().unwrap_or(""),
        cluster = %cluster_id,
        window = %window_label,
        node = %plan.node,
        evict = plan.evict_count,
        skip = plan.skip_count,
        blocked = plan.blocked_count,
        tickets = state.drains.len(),
        "drain prepared"
    );
    Ok(plan)
}

/// Execute exactly what a drain ticket holds (consumes the ticket): cordon
/// the node, then evict the frozen pod set in listing order. Progress is
/// pushed on `on_event` (one Channel per execute, CS-15 pattern); the final
/// [`DrainSummary`] is also returned. No detached task (design §3.5): the
/// command future awaits the whole run; a `Channel::send` failure (window
/// gone) sets the cancel flag. The node stays cordoned whatever happens.
///
/// # Errors
/// [`IpcError::Invalid`] on an unknown / expired / foreign drain id or a
/// drain of this node already running; [`IpcError::NotFound`] (cluster not
/// connected). Request failures are reported in the summary, not as errors.
#[tauri::command]
#[specta::specta]
pub async fn node_drain_execute(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: DrainExecuteRequest,
    on_event: tauri::ipc::Channel<DrainEvent>,
) -> Result<DrainSummary, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    validate_drain_id(&request.drain_id)?;

    // CS-23 F1: resolve the claim against this window's binding first.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    // D10: forward every event to the Channel; a send failure means the
    // window is gone — cancel the run (checked before each request and in
    // the backoff sleeps, ≤ 50 ms).
    let drains = Arc::clone(&state.drains);
    let window_label = window.label().to_owned();
    let drain_id = request.drain_id.clone();
    let mut forward = move |event: DrainEvent| {
        if on_event.send(event).is_err() {
            drains.cancel(&window_label, &drain_id);
        }
    };
    let summary = state
        .drains
        .execute(&conn, window.label(), &request, &mut forward)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        drain_id = %request.drain_id,
        cluster = %cluster_id,
        window = %window.label(),
        outcome = ?summary.state,
        cordoned = summary.cordoned,
        pods = summary.results.len(),
        tickets = state.drains.len(),
        "drain executed"
    );
    Ok(summary)
}

/// Ask a running drain of THIS window to stop (no further evictions; the
/// node stays cordoned). Window-scoped by design (D13): no cluster selector —
/// the session only matches drains registered under this window's label.
/// Returns whether a running drain was found and signalled.
///
/// # Errors
/// [`IpcError::Invalid`] when `drainId` is blank or too long.
#[tauri::command]
#[specta::specta]
pub async fn node_drain_cancel(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    drain_id: String,
) -> Result<bool, IpcError> {
    // --- boundary validation (untrusted; before any lookup) ---
    validate_drain_id(&drain_id)?;
    let cancelled = state.drains.cancel(window.label(), &drain_id);
    tracing::debug!(
        drain_id = %drain_id,
        window = %window.label(),
        cancelled,
        "drain cancel requested"
    );
    Ok(cancelled)
}

/// Drop the window's drain tickets and cancel its running drains (hook in
/// `lifecycle::stop_window_sessions` next to the CS-12 confirms — D-22-3-a).
pub async fn stop_window_drains(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let closed = state.drains.close_window(label);
    if closed > 0 {
        tracing::debug!(window = label, tickets = closed, "dropped window drain tickets");
    }
}

/// Drop every drain ticket of a disconnected/replaced cluster and cancel its
/// running drains (hook in `lifecycle::stop_cluster_sessions` — D-22-3-a).
pub async fn stop_cluster_drains(state: &AppState, cluster_id: &str) {
    let closed = state.drains.close_cluster(cluster_id);
    if closed > 0 {
        tracing::debug!(
            cluster = cluster_id,
            tickets = closed,
            "dropped cluster drain tickets"
        );
    }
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

/// Boundary check for the untrusted `drainId` argument (same rules as
/// `DrainSession::execute`: non-blank, ≤ [`MAX_DRAIN_ID_LEN`] chars).
fn validate_drain_id(drain_id: &str) -> Result<(), IpcError> {
    if drain_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`drainId` must not be empty — run a drain preview first and use its id".to_owned(),
        });
    }
    if drain_id.chars().count() > MAX_DRAIN_ID_LEN {
        return Err(IpcError::Invalid {
            message: format!(
                "`drainId` is too long (max {MAX_DRAIN_ID_LEN} chars) — run a drain preview first and use its id"
            ),
        });
    }
    Ok(())
}
