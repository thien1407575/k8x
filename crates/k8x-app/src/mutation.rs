//! Confirmed mutations IPC — delete / scale / restart + RBAC preflight
//! (CS-12-1, Zone B). Frozen contract: openspec/changes/cs-12-mutations/
//! design.md §3.2 — logic and wire shapes are pinned by
//! `crates/k8x-kube/tests/mutation.rs` (this crate has no tests).
//!
//! Rules (implementer):
//! - validate FIRST (`target.validate()` + namespaced / `request.validate()` /
//!   confirm id non-blank ≤ `MAX_CONFIRM_ID_LEN`), before any lock or network;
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
//!
//! Stub (`[red]`): every command returns "not implemented".

use k8x_kube::manifest::ResourceRef;
use k8x_kube::mutation::{
    MutationAccess, MutationDone, MutationExecuteRequest, MutationPlan, MutationPrepareRequest,
};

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
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<MutationAccess, IpcError> {
    let _ = (&state, &cluster_id, &target);
    Err(not_implemented())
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
    let _ = (&window, &state, &request);
    Err(not_implemented())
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
    let _ = (&window, &state, &request);
    Err(not_implemented())
}

/// Drop every confirm ticket of a reloaded/destroyed window (hook in `lib.rs`).
pub async fn stop_window_mutation_confirms(app: &tauri::AppHandle, label: &str) {
    let _ = (app, label);
}

/// Drop every confirm ticket of a disconnected/replaced cluster (hook in
/// `commands.rs` next to `stop_cluster_manifest_tickets`).
pub async fn stop_cluster_mutation_confirms(state: &AppState, cluster_id: &str) {
    let _ = (state, cluster_id);
}

fn not_implemented() -> IpcError {
    IpcError::Invalid {
        message: "not implemented (CS-12-1 stub)".to_owned(),
    }
}
