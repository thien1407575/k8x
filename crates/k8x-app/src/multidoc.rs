//! Multi-document YAML batch dry-run / apply IPC (CS-33 slice 33-2a, Zone B).
//! Glue only: logic lives in `k8x_kube::multidoc` (tested there — this crate
//! has no tests). Design: openspec/changes/cs-33-helm-topology/design.md §3.
//!
//! Rules:
//! - validate FIRST (`request.validate()`), then `resolve_cluster(` BEFORE any
//!   connection / session lookup (CS-23 F1: the window binding is the authority,
//!   the client id is only a claim);
//! - clone the `Arc<ClusterConnection>`, release the lock before any await;
//! - the batch ticket is bound to `{window label, resolved cluster id,
//!   connection identity}`; after a dry-run that issued a confirm id the
//!   connection and the window binding are re-checked and the ticket revoked
//!   on mismatch;
//! - NOT reachable from agents (`yaml.applyDocuments` is `agentAllowed: false`);
//! - tracing: counts, ids and outcome kinds only — never document text,
//!   bodies, URLs or tokens.
//!
//! Lifecycle hooks [`stop_window_multidoc_tickets`] / [`stop_cluster_multidoc_tickets`]
//! drop the tickets of a reloaded window / disconnected cluster; the call sites
//! live in `lifecycle.rs` (Opus integration step — not in this slice's file list).

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, Weak};
use std::time::Instant;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ClusterDiscovery, DISCOVERY_TIMEOUT};
use k8x_kube::manifest::{MANIFEST_TIMEOUT, ManifestOwner};
use k8x_kube::multidoc::{BatchApply, BatchDryRun, MultiDocApplyRequest, MultiDocDryRunRequest};
use tauri::Manager as _;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Dry-run a multi-document YAML text against the window's cluster; issues ONE
/// single-use batch confirm id, and only when every document is ready/deferred.
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected), [`IpcError::K8s`] (timeout, response too large, …).
#[tauri::command]
#[specta::specta]
pub async fn manifest_docs_dry_run(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: MultiDocDryRunRequest,
) -> Result<BatchDryRun, IpcError> {
    request.validate().map_err(IpcError::from)?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let discovery = discovery_for(&state, &cluster_id, &conn).await?;
    let window_label = window.label().to_owned();
    let owner = ManifestOwner {
        window_label: window_label.clone(),
        cluster_id: cluster_id.clone(),
    };
    let id = conn_id(&conn);
    let outcome = state
        .multidocs
        .dry_run(&conn, id, &discovery, owner, &request, MANIFEST_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    // Defence in depth: the cluster may have been disconnected / replaced or
    // the window rebound while the dry-run ran — such a ticket must never be
    // usable. `take` with the issuing identity consumes (revokes) it.
    if let Some(confirm_id) = &outcome.confirm_id {
        let still_current = state
            .connections
            .lock()
            .await
            .get(&cluster_id)
            .is_some_and(|current| Arc::ptr_eq(current, &conn))
            && crate::window::window_is_bound(&state, &window_label, &cluster_id);
        if !still_current {
            let _ = state
                .multidocs
                .tickets()
                .take(&window_label, &cluster_id, id, confirm_id);
            return Err(IpcError::Invalid {
                message: "cluster connection changed — review again".to_owned(),
            });
        }
    }
    tracing::debug!(
        cluster = %cluster_id,
        window = %window_label,
        documents = outcome.documents.len(),
        can_apply = outcome.can_apply,
        force = outcome.force,
        tickets = state.multidocs.tickets().len(),
        "multi-document dry-run"
    );
    Ok(outcome)
}

/// Apply exactly what a batch ticket holds, document by document, continuing
/// past failures (consumes the ticket; no rollback, no cross-document
/// transaction).
///
/// # Errors
/// [`IpcError::Invalid`] on an unknown / expired / foreign ticket; otherwise
/// as [`manifest_docs_dry_run`].
#[tauri::command]
#[specta::specta]
pub async fn manifest_docs_apply(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: MultiDocApplyRequest,
) -> Result<BatchApply, IpcError> {
    request.validate().map_err(IpcError::from)?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    // The session keys the ticket take on the RESOLVED cluster id, not the raw
    // one from the webview (H4-2).
    let resolved = MultiDocApplyRequest {
        cluster_id: cluster_id.clone(),
        confirm_id: request.confirm_id,
    };
    let conn = connected(&state, &cluster_id).await?;
    let discovery = discovery_for(&state, &cluster_id, &conn).await?;
    let id = conn_id(&conn);
    let outcome = state
        .multidocs
        .apply(&conn, id, &discovery, window.label(), &resolved, MANIFEST_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    tracing::debug!(
        cluster = %cluster_id,
        window = %window.label(),
        documents = outcome.documents.len(),
        applied = outcome.applied,
        failed = outcome.failed,
        "multi-document apply"
    );
    Ok(outcome)
}

/// Drop every batch ticket of a reloaded/destroyed window.
pub async fn stop_window_multidoc_tickets(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let closed = state.multidocs.close_window(label);
    if closed > 0 {
        tracing::debug!(window = label, tickets = closed, "dropped window batch tickets");
    }
}

/// Drop every batch ticket of a disconnected/replaced cluster.
pub async fn stop_cluster_multidoc_tickets(state: &AppState, cluster_id: &str) {
    let closed = state.multidocs.close_cluster(cluster_id);
    if closed > 0 {
        tracing::debug!(
            cluster = cluster_id,
            tickets = closed,
            "dropped cluster batch tickets"
        );
    }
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

/// Cached or fresh aggregated discovery (the same cache `resource_discover`
/// fills). No lock is held across the network call.
async fn discovery_for(
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
    conn: &Arc<ClusterConnection>,
) -> Result<Arc<ClusterDiscovery>, IpcError> {
    {
        let cache = state.discovery.lock().await;
        if let Some(value) = cache.get(cluster_id, conn, Instant::now()) {
            return Ok(value);
        }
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

/// Opaque, process-unique identity of a connection: a reconnect (a new `Arc`)
/// gets a new id; while the `Weak` is kept the allocation cannot be reused, so
/// pointer equality is exact. Dead entries are pruned on every call.
fn conn_id(conn: &Arc<ClusterConnection>) -> u64 {
    static IDS: Mutex<Vec<(Weak<ClusterConnection>, u64)>> = Mutex::new(Vec::new());
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let mut ids = IDS.lock().unwrap_or_else(|e| e.into_inner());
    ids.retain(|(weak, _)| weak.strong_count() > 0);
    if let Some((_, id)) = ids
        .iter()
        .find(|(weak, _)| std::ptr::eq(weak.as_ptr(), Arc::as_ptr(conn)))
    {
        return *id;
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    ids.push((Arc::downgrade(conn), id));
    id
}
