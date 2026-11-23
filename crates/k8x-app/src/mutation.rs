//! Confirmed mutations IPC — delete / scale / restart + RBAC preflight
//! (CS-12-1, Zone B). Frozen contract: openspec/changes/cs-12-mutations/
//! design.md §3.2 — logic and wire shapes are pinned by
//! `crates/k8x-kube/tests/mutation.rs` (this crate has no tests).
//!
//! CS-28 (slice 28-2, Zone B): `namespace: None` branches the SAME three
//! commands onto the cluster-scoped delete path (design D2, no new IPC
//! commands): `discovery_for` → `ClusterScopeProof::verify` → the
//! `*_cluster_scoped` functions of `k8x_kube::mutation`. Scope is PROVEN from
//! discovery, never claimed by a missing namespace; any failure (discovery
//! unavailable, unproven scope, protected object, non-Delete action) is a
//! static error with zero mutation requests (fail closed). `execute` is
//! unchanged — cluster-scoped tickets share the CS-12 ticket store. The
//! namespaced path is byte-identical to CS-12; its refusals of
//! `namespace: None` inside `k8x_kube` stay pinned by the CS-12 tests.
//!
//! Rules (implementer):
//! - validate FIRST (`target.validate()` + namespaced / `request.validate()` /
//!   cluster-scoped pure checks / confirm id non-blank ≤ `MAX_CONFIRM_ID_LEN`),
//!   before any lock or network;
//! - the connection is `state.connections[clusterId]` (cloned `Arc`, lock
//!   released before any await) — never a new client, never kubeconfig
//!   `current-context`; not connected ⇒ `IpcError::NotFound`;
//! - `MutationSession` (in `AppState.mutations`) owns the confirm tickets;
//!   owner = `{window.label(), clusterId}`; after a successful prepare the
//!   connection is re-checked (`Arc::ptr_eq`) and the ticket revoked on
//!   mismatch ("cluster connection changed — review again");
//! - window reload/destroy ⇒ [`stop_window_mutation_confirms`];
//!   `cluster_disconnect` and reconnect-replace ⇒ [`stop_cluster_mutation_confirms`];
//! - NOT reachable from agents (no MCP/ACP path; `resource.delete` /
//!   `resource.scale` / `resource.restart` are `agentAllowed: false`);
//! - tracing: confirm ids, GVR, namespace, name, action, outcome — never
//!   bodies, URLs or tokens.

use std::sync::Arc;
use std::time::Instant;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ClusterDiscovery, DISCOVERY_TIMEOUT};
use k8x_kube::manifest::{MAX_CLUSTER_ID_CHARS, ManifestOwner, ResourceRef};
use k8x_kube::mutation::{
    ACCESS_TIMEOUT, ClusterScopeProof, MAX_CONFIRM_ID_LEN, MUTATION_TIMEOUT, MutationAccess, MutationAction,
    MutationDone, MutationExecuteRequest, MutationPlan, MutationPrepareRequest, mutation_access,
    mutation_access_cluster_scoped,
};
use tauri::Manager as _;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// RBAC preflight (SelfSubjectAccessReview per applicable action).
///
/// # Errors
/// [`IpcError::Invalid`] (validation, cluster-scoped target),
/// [`IpcError::NotFound`] (cluster not connected). Review failures are
/// `unknown`, never an error.
#[tauri::command]
#[specta::specta]
pub async fn resource_mutation_access(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<MutationAccess, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    target.validate().map_err(IpcError::from)?;

    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    // CS-28 D2: a missing namespace never selects the cluster path by itself
    // — the scope must be PROVEN from discovery (fail closed, zero mutation
    // requests on any refusal). The namespaced call order is unchanged.
    let access = if target.namespace.is_none() {
        let discovery = discovery_for(&state, &cluster_id, &conn).await?;
        let proof = ClusterScopeProof::verify(&discovery, &target).map_err(IpcError::from)?;
        mutation_access_cluster_scoped(&conn, &proof, ACCESS_TIMEOUT).await
    } else {
        mutation_access(&conn, &target, ACCESS_TIMEOUT)
            .await
            .map_err(IpcError::from)?
    };
    tracing::debug!(
        cluster = %cluster_id,
        group = %target.group,
        version = %target.version,
        resource = %target.resource,
        namespace = target.namespace.as_deref().unwrap_or(""),
        name = %target.name,
        delete = ?access.delete,
        scale = ?access.scale,
        restart = ?access.restart,
        "mutation access checked"
    );
    Ok(access)
}

/// GET + server dry-run of one mutation; issues a single-use confirm ticket.
///
/// # Errors
/// [`IpcError::Invalid`] (validation, paused Deployment, connection changed),
/// [`IpcError::NotFound`] (not connected), [`IpcError::K8s`] (RBAC, not
/// found, conflict, invalid, too large, timeout).
#[tauri::command]
#[specta::specta]
pub async fn resource_mutation_prepare(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: MutationPrepareRequest,
) -> Result<MutationPlan, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    // CS-28 D2/D8: the CS-12 `request.validate()` (namespace required) owns
    // the namespaced path only; the cluster path gets the same pure checks
    // minus the namespace requirement, Delete-only, before any lock/network.
    // Merge CS-22 x CS-28 (G2 M1): only a namespace-less DELETE takes the
    // cluster path; CS-22 cordon/uncordon (namespace-less by design, D2) and
    // every other action stay on `request.validate()`, which fails closed on
    // a missing namespace for anything but the cordon family on v1/nodes.
    let cluster_delete =
        request.target.namespace.is_none() && matches!(request.action, MutationAction::Delete);
    if cluster_delete {
        validate_cluster_scoped_request(&request)?;
    } else {
        request.validate().map_err(IpcError::from)?;
    }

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
    let plan = if cluster_delete {
        // CS-28 D1/D2: discovery → scope proof → cluster-scoped prepare.
        // Any failure is a static error with zero mutation requests; the
        // proof is the only way in (protected objects refused, D4).
        let discovery = discovery_for(&state, &cluster_id, &conn).await?;
        let proof = ClusterScopeProof::verify(&discovery, &request.target).map_err(IpcError::from)?;
        state
            .mutations
            .prepare_cluster_scoped(&conn, owner, &request, &proof, MUTATION_TIMEOUT)
            .await
            .map_err(IpcError::from)?
    } else {
        state
            .mutations
            .prepare(&conn, owner, &request, MUTATION_TIMEOUT)
            .await
            .map_err(IpcError::from)?
    };
    // Defence in depth (T2): the cluster may have been disconnected or
    // replaced while the GET + dry-run ran, or the window rebound/unbound
    // (CS-23-2c MEDIUM-1). A ticket reviewed against another connection or a
    // dead binding must never be usable — revoke it (OQ-2c-3).
    let still_current = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .is_some_and(|current| Arc::ptr_eq(current, &conn))
        && crate::window::window_is_bound(&state, &window_label, &cluster_id);
    if !still_current {
        state.mutations.revoke(&plan.confirm_id);
        return Err(IpcError::Invalid {
            message: "cluster connection changed — review again".to_owned(),
        });
    }
    // Ids / GVR / action / outcome only — never request bodies or object content.
    let target = &request.target;
    tracing::debug!(
        confirm_id = %plan.confirm_id,
        cluster = %cluster_id,
        window = %window.label(),
        group = %target.group,
        version = %target.version,
        resource = %target.resource,
        namespace = %plan.namespace,
        name = %plan.name,
        action = action_label(request.action),
        terminating = plan.terminating,
        confirms = state.mutations.len(),
        "mutation prepared"
    );
    Ok(plan)
}

/// Execute exactly what a confirm ticket holds (consumes the ticket).
///
/// # Errors
/// [`IpcError::Invalid`] on an unknown / expired / foreign confirmation;
/// otherwise as [`resource_mutation_prepare`].
#[tauri::command]
#[specta::specta]
pub async fn resource_mutation_execute(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: MutationExecuteRequest,
) -> Result<MutationDone, IpcError> {
    // Unchanged by CS-28 (design D2): cluster-scoped tickets share the same
    // store and execute through this exact path — no target or scope on the
    // wire, only `{clusterId, confirmId}` + window.
    // --- boundary validation (untrusted; before any lock/network) ---
    validate_confirm_id(&request.confirm_id)?;

    // CS-23 F1: resolve the claim against this window's binding first.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let done = state
        .mutations
        .execute(&conn, window.label(), &request, MUTATION_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        confirm_id = %request.confirm_id,
        cluster = %cluster_id,
        window = %window.label(),
        namespace = %done.namespace,
        name = %done.name,
        action = action_label(done.action),
        confirms = state.mutations.len(),
        "mutation executed"
    );
    Ok(done)
}

/// Drop every confirm ticket of a reloaded/destroyed window (hook in `lib.rs`).
pub async fn stop_window_mutation_confirms(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let closed = state.mutations.close_window(label);
    if closed > 0 {
        tracing::debug!(
            window = label,
            confirms = closed,
            "dropped window mutation confirms"
        );
    }
}

/// Drop every confirm ticket of a disconnected/replaced cluster (hook in
/// `commands.rs` next to `stop_cluster_manifest_tickets`).
pub async fn stop_cluster_mutation_confirms(state: &AppState, cluster_id: &str) {
    let closed = state.mutations.close_cluster(cluster_id);
    if closed > 0 {
        tracing::debug!(
            cluster = cluster_id,
            confirms = closed,
            "dropped cluster mutation confirms"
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

/// Pure boundary checks of a cluster-scoped prepare request (CS-28 D2/D8),
/// before any lock or network: `clusterId` non-blank ≤
/// [`MAX_CLUSTER_ID_CHARS`] chars, `target.validate()`, Delete only (a
/// non-Delete action is refused with zero requests — not even discovery).
/// The scope itself is proven later from discovery
/// ([`ClusterScopeProof::verify`]); `prepare_cluster_scoped` re-checks every
/// field (defence in depth). Static messages only — never echoes input.
fn validate_cluster_scoped_request(request: &MutationPrepareRequest) -> Result<(), IpcError> {
    if request.cluster_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`clusterId` must not be empty — connect a cluster and retry".to_owned(),
        });
    }
    if request.cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(IpcError::Invalid {
            message: format!(
                "`clusterId` is too long (max {MAX_CLUSTER_ID_CHARS} chars) — use a valid context name"
            ),
        });
    }
    request.target.validate().map_err(IpcError::from)?;
    if !matches!(request.action, MutationAction::Delete) {
        return Err(IpcError::Invalid {
            message: "`action` is not supported for cluster-scoped objects — only delete is offered"
                .to_owned(),
        });
    }
    Ok(())
}

/// Cached discovery of this connection, or one fresh run (CS-28 D2; same
/// pattern as `object_view::discovery_for`). No lock is held across the
/// network call; the cache is inserted on success only. A discovery failure
/// fails the command closed — no scope proof, no mutation request.
async fn discovery_for(
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
    conn: &Arc<ClusterConnection>,
) -> Result<Arc<ClusterDiscovery>, IpcError> {
    if let Some(value) = state.discovery.lock().await.get(cluster_id, conn, Instant::now()) {
        return Ok(value);
    }
    let value = Arc::new(
        k8x_kube::discovery::discover(conn, DISCOVERY_TIMEOUT)
            .await
            .map_err(IpcError::from)?,
    );
    state
        .discovery
        .lock()
        .await
        .insert(cluster_id, conn, Instant::now(), value.clone());
    Ok(value)
}

/// Boundary check for the untrusted `confirmId` argument (same rules as
/// `MutationSession::execute`: non-blank, ≤ [`MAX_CONFIRM_ID_LEN`] chars).
fn validate_confirm_id(confirm_id: &str) -> Result<(), IpcError> {
    if confirm_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`confirmId` must not be empty — review the mutation first and use its confirmation"
                .to_owned(),
        });
    }
    if confirm_id.chars().count() > MAX_CONFIRM_ID_LEN {
        return Err(IpcError::Invalid {
            message: format!(
                "`confirmId` is too long (max {MAX_CONFIRM_ID_LEN} chars) — review the mutation first and use its confirmation"
            ),
        });
    }
    Ok(())
}

/// Static wire label of an action for tracing (never object content).
fn action_label(action: MutationAction) -> &'static str {
    match action {
        MutationAction::Delete => "delete",
        MutationAction::ForceDelete => "forceDelete",
        MutationAction::Scale { .. } => "scale",
        MutationAction::Restart => "restart",
        MutationAction::Undo { .. } => "undo",
        MutationAction::Cordon => "cordon",
        MutationAction::Uncordon => "uncordon",
    }
}
