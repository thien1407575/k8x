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
//! - tickets are bound to the dry-run `Arc` connection (`ptr_eq`); after a Ready
//!   dry-run the connection is re-checked and the ticket revoked on mismatch;
//! - `ManifestSession` (in `AppState.manifests`) owns the tickets; owner =
//!   `{window.label(), clusterId}`; this file is glue only;
//! - window reload/destroy ⇒ [`stop_window_manifest_tickets`];
//!   `cluster_disconnect` and reconnect-replace ⇒ [`stop_cluster_manifest_tickets`];
//! - NOT reachable from agents (no MCP/ACP path; `resource.editYaml` is
//!   `agentAllowed: false`);
//! - tracing: ticket ids, GVR, namespace, name, outcome kind and counts only —
//!   never document text, bodies, URLs or tokens.

use std::sync::Arc;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::manifest::{
    ApplyOutcome, DryRunOutcome, MANIFEST_TIMEOUT, MAX_TICKET_ID_LEN, ManifestApplyRequest,
    ManifestDryRunRequest, ManifestOwner, ManifestView, ResourceRef,
};
use tauri::Manager as _;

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
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<ManifestView, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    target.validate().map_err(IpcError::from)?;

    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let view = k8x_kube::manifest::view_manifest(&conn, &target, MANIFEST_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        cluster = %cluster_id,
        group = %target.group,
        version = %target.version,
        resource = %target.resource,
        namespace = target.namespace.as_deref().unwrap_or(""),
        name = %target.name,
        masked = view.masked,
        editable = view.editable,
        text_bytes = view.text.len(),
        "manifest viewed"
    );
    Ok(view)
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
    let outcome = state
        .manifests
        .dry_run(&conn, owner, &request, MANIFEST_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    // Defence in depth (T2): the cluster may have been disconnected or
    // replaced while the dry-run ran, or the window rebound/unbound
    // (CS-23-2c MEDIUM-1). A ticket diffed against another connection or a
    // dead binding must never be usable — revoke it (OQ-2c-3).
    if let DryRunOutcome::Ready { ticket_id, .. } = &outcome {
        let still_current = state
            .connections
            .lock()
            .await
            .get(&cluster_id)
            .is_some_and(|current| Arc::ptr_eq(current, &conn))
            && crate::window::window_is_bound(&state, &window_label, &cluster_id);
        if !still_current {
            state.manifests.revoke(ticket_id);
            return Err(IpcError::Invalid {
                message: "cluster connection changed — review again".to_owned(),
            });
        }
    }
    // Ids / GVR / outcome kind / counts only — never the document text.
    let target = &request.target;
    match &outcome {
        DryRunOutcome::Ready {
            ticket_id,
            changed,
            force,
            ..
        } => tracing::debug!(
            ticket_id = %ticket_id,
            cluster = %cluster_id,
            window = %window.label(),
            resource = %target.resource,
            namespace = target.namespace.as_deref().unwrap_or(""),
            name = %target.name,
            changed,
            force,
            tickets = state.manifests.len(),
            "manifest dry-run ready"
        ),
        DryRunOutcome::Conflict { conflicts } => tracing::debug!(
            cluster = %cluster_id,
            window = %window.label(),
            resource = %target.resource,
            name = %target.name,
            conflicts = conflicts.len(),
            "manifest dry-run conflict"
        ),
        DryRunOutcome::Invalid { causes } => tracing::debug!(
            cluster = %cluster_id,
            window = %window.label(),
            resource = %target.resource,
            name = %target.name,
            causes = causes.len(),
            "manifest dry-run invalid"
        ),
    }
    Ok(outcome)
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
    // --- boundary validation (untrusted; before any lock/network) ---
    validate_ticket_id(&request.ticket_id)?;

    // CS-23 F1: resolve the claim against this window's binding first.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let outcome = state
        .manifests
        .apply(&conn, window.label(), &request, MANIFEST_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    match &outcome {
        ApplyOutcome::Applied { .. } => tracing::debug!(
            ticket_id = %request.ticket_id,
            cluster = %cluster_id,
            window = %window.label(),
            tickets = state.manifests.len(),
            "manifest applied"
        ),
        ApplyOutcome::Conflict { conflicts } => tracing::debug!(
            ticket_id = %request.ticket_id,
            cluster = %cluster_id,
            window = %window.label(),
            conflicts = conflicts.len(),
            "manifest apply conflict"
        ),
        ApplyOutcome::Invalid { causes } => tracing::debug!(
            ticket_id = %request.ticket_id,
            cluster = %cluster_id,
            window = %window.label(),
            causes = causes.len(),
            "manifest apply invalid"
        ),
    }
    Ok(outcome)
}

/// Drop every apply ticket of a reloaded/destroyed window (hook in `lib.rs`).
pub async fn stop_window_manifest_tickets(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let closed = state.manifests.close_window(label);
    if closed > 0 {
        tracing::debug!(
            window = label,
            tickets = closed,
            "dropped window manifest tickets"
        );
    }
}

/// Drop every apply ticket of a disconnected/replaced cluster (hook in
/// `commands.rs` next to `stop_cluster_port_forwards`).
pub async fn stop_cluster_manifest_tickets(state: &AppState, cluster_id: &str) {
    let closed = state.manifests.close_cluster(cluster_id);
    if closed > 0 {
        tracing::debug!(
            cluster = cluster_id,
            tickets = closed,
            "dropped cluster manifest tickets"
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

/// Boundary check for the untrusted `ticketId` argument (same rules as
/// `ManifestSession::apply`: non-blank, ≤ [`MAX_TICKET_ID_LEN`] chars).
fn validate_ticket_id(ticket_id: &str) -> Result<(), IpcError> {
    if ticket_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`ticketId` must not be empty — run a dry-run first and use its ticket".to_owned(),
        });
    }
    if ticket_id.chars().count() > MAX_TICKET_ID_LEN {
        return Err(IpcError::Invalid {
            message: format!(
                "`ticketId` is too long (max {MAX_TICKET_ID_LEN} chars) — run a dry-run first and use its ticket"
            ),
        });
    }
    Ok(())
}
