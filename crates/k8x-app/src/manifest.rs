//! Manifest view / dry-run / SSA apply IPC (CS-09-1, Zone B). Frozen contract:
//! openspec/changes/cs-09-yaml-apply/design.md §3.2 — logic and wire shapes are
//! pinned by `crates/k8x-kube/tests/manifest.rs` (this crate has no tests).
//!
//! Rules (implementer):
//! - validate FIRST (`target.validate()` / `request.validate()` / ticket id
//!   non-blank ≤ `MAX_TICKET_ID_LEN`), before any lock or network;
//! - the connection is `state.connections[clusterId]` (cloned `Arc`, lock
//!   released before any await) — never a new client, never kubeconfig
//!   `current-context`; not connected ⇒ `IpcError::NotFound`;
//! - `ManifestSession` (in `AppState.manifests`) owns the tickets; owner =
//!   `{window.label(), clusterId}`; this file is glue only;
//! - window reload/destroy ⇒ [`stop_window_manifest_tickets`];
//!   `cluster_disconnect` and reconnect-replace ⇒ [`stop_cluster_manifest_tickets`];
//! - NOT reachable from agents (no MCP/ACP path; `resource.editYaml` is
//!   `agentAllowed: false`);
//! - tracing: ticket ids, GVR, namespace, name, outcome kind and counts only —
//!   never document text, bodies, URLs or tokens.
//!
//! Stub (`[red]`): every command returns "not implemented".

use k8x_kube::manifest::{
    ApplyOutcome, DryRunOutcome, ManifestApplyRequest, ManifestDryRunRequest, ManifestView, ResourceRef,
};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// View one object (normalized; Secrets masked and read-only).
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected), [`IpcError::K8s`] (RBAC `get`, not found, too large, timeout).
#[tauri::command]
#[specta::specta]
pub async fn resource_manifest_view(
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<ManifestView, IpcError> {
    let _ = (&state, &cluster_id, &target);
    Err(not_implemented())
}

/// Server-side dry-run of an edited document; issues a single-use apply ticket.
///
/// # Errors
/// As [`resource_manifest_view`] (+ RBAC `patch`, Secret refusal).
#[tauri::command]
#[specta::specta]
pub async fn resource_manifest_dry_run(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: ManifestDryRunRequest,
) -> Result<DryRunOutcome, IpcError> {
    let _ = (&window, &state, &request);
    Err(not_implemented())
}

/// Apply exactly what a dry-run ticket holds (consumes the ticket).
///
/// # Errors
/// [`IpcError::Invalid`] on an unknown / expired / foreign ticket; otherwise
/// as [`resource_manifest_dry_run`].
#[tauri::command]
#[specta::specta]
pub async fn resource_manifest_apply(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: ManifestApplyRequest,
) -> Result<ApplyOutcome, IpcError> {
    let _ = (&window, &state, &request);
    Err(not_implemented())
}

/// Drop every apply ticket of a reloaded/destroyed window (hook in `lib.rs`).
pub async fn stop_window_manifest_tickets(app: &tauri::AppHandle, label: &str) {
    let _ = (app, label);
}

/// Drop every apply ticket of a disconnected/replaced cluster (hook in
/// `commands.rs` next to `stop_cluster_port_forwards`).
pub async fn stop_cluster_manifest_tickets(state: &AppState, cluster_id: &str) {
    let _ = (state, cluster_id);
}

fn not_implemented() -> IpcError {
    IpcError::Invalid {
        message: "manifest view/apply is not implemented yet".to_owned(),
    }
}
