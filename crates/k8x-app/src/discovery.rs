//! Discovery + generic table IPC commands (CS-13a-1, Zone B).
//!
//! Request/response only — no task, no event, no window state ⇒ nothing to
//! clean up on window reload/destroy (ipc-contract §13.3 precedent). Domain
//! logic lives in `k8x_kube::{discovery, table}` (tested there — this crate
//! has no test target, tauri#14580).
//!
//! Frozen behaviour (openspec/changes/cs-13a-discovery-generic-table/design.md):
//!
//! `resource_discover(clusterId, refresh)`:
//! 1. `clusterId` non-blank, ≤ [`MAX_CLUSTER_ID_LEN`] chars ⇒ else `Invalid`
//!    (message contains `clusterId`).
//! 2. Clone the `Arc<ClusterConnection>` and release the `connections` lock
//!    (`NotFound` "cluster `<id>` is not connected" — never auto-connect).
//! 3. `refresh` first asks `state.discovery`
//!    `try_force_refresh(id, Instant::now())` (CS-H1 design §5: one forced
//!    run per 10 s per cluster; a reconnect does not reset it). Denied ⇒
//!    treated as `refresh = false`: a cache hit ⇒ return a clone (lock
//!    released before returning); a miss always fetches (never throttled).
//! 4. Granted refresh or miss ⇒ `k8x_kube::discovery::discover(&conn,
//!    DISCOVERY_TIMEOUT)` **without holding any lock**; on success `insert`
//!    (same `conn`) and return; on error return it (`IpcError::from`) and
//!    leave the cache as is.
//!
//! `resource_list_table(request)`:
//! 1. `k8x_kube::table::validate_table_request` ⇒ `Invalid`.
//! 2. Connection as above (`NotFound`).
//! 3. Discovery as in `resource_discover` with `refresh = false`.
//! 4. `k8x_kube::table::list_table(&conn, &discovery, &request, TABLE_TIMEOUT)`.
//!    If it fails with `K8s { code: NotFound, reason: "resource type not
//!    found" }` **and** step 3 was a cache hit ⇒ ask the same per-cluster
//!    throttle: granted ⇒ run discovery once more (refresh, insert) and
//!    retry `list_table` once (a CRD installed after the cached run);
//!    denied ⇒ return the original error unchanged. Never more than one
//!    retry.
//!
//! No `tracing` of names, selectors, continue tokens or bodies.

use std::sync::Arc;
use std::time::Instant;

use k8x_core::echo::not_connected_message;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ClusterDiscovery, DISCOVERY_TIMEOUT};
use k8x_kube::table::{ResourceTablePage, TABLE_TIMEOUT, TableListRequest};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Same ceiling as every other `clusterId` argument (ipc-contract §8.3).
pub const MAX_CLUSTER_ID_LEN: usize = 253;

/// Aggregated discovery of a connected cluster (cached per connection, TTL
/// `k8x_kube::discovery::DISCOVERY_TTL`; `refresh` bypasses the cache).
///
/// # Errors
/// `Invalid` / `NotFound` / `K8s` (timeout, API errors, too large,
/// unsupported or invalid discovery).
#[tauri::command]
#[specta::specta]
pub async fn resource_discover(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    refresh: bool,
) -> Result<ClusterDiscovery, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let (discovery, _from_cache) = discovery_for(&state, &cluster_id, &conn, refresh).await?;
    Ok(discovery.as_ref().clone())
}

/// One page of the server-side table of any listable GVR.
///
/// # Errors
/// `Invalid` / `NotFound` / `K8s` (see `k8x_kube::table::list_table`).
#[tauri::command]
#[specta::specta]
pub async fn resource_list_table(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: TableListRequest,
) -> Result<ResourceTablePage, IpcError> {
    k8x_kube::table::validate_table_request(&request).map_err(IpcError::from)?;
    // CS-23 F1: resolve the claim against this window's binding BEFORE any
    // connection/discovery lookup.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let (discovery, from_cache) = discovery_for(&state, &cluster_id, &conn, false).await?;
    match k8x_kube::table::list_table(&conn, &discovery, &request, TABLE_TIMEOUT).await {
        Ok(page) => Ok(page),
        Err(err) => {
            // A CRD may have been installed after the cached discovery run:
            // refresh once, retry once — never more. The forced run shares the
            // per-cluster throttle (CS-H1 design §5); when denied, the original
            // error is returned unchanged.
            let retryable = from_cache
                && matches!(
                    &err,
                    K8xError::K8s { code: K8sErrorCode::NotFound, reason, .. }
                        if reason == "resource type not found"
                );
            if retryable
                && state
                    .discovery
                    .lock()
                    .await
                    .try_force_refresh(&cluster_id, Instant::now())
            {
                let discovery = fetch_and_cache(&state, &cluster_id, &conn).await?;
                return k8x_kube::table::list_table(&conn, &discovery, &request, TABLE_TIMEOUT)
                    .await
                    .map_err(IpcError::from);
            }
            Err(IpcError::from(err))
        }
    }
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/// `clusterId` is an opaque context name: non-blank and bounded in chars.
fn validate_cluster_id(cluster_id: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() || cluster_id.chars().count() > MAX_CLUSTER_ID_LEN {
        return Err(IpcError::Invalid {
            message: "`clusterId` must be non-blank and at most 253 characters".to_owned(),
        });
    }
    Ok(())
}

/// Look up a live connection, cloning the `Arc` and releasing the lock before
/// any network call. Never auto-connects.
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

/// Cached or fresh discovery, plus whether it was a cache hit. A `refresh`
/// must first win the per-cluster throttle (`try_force_refresh`); a denied
/// refresh degrades to a plain cache lookup (a miss still fetches). No lock
/// is held across the network call.
async fn discovery_for(
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
    conn: &Arc<ClusterConnection>,
    refresh: bool,
) -> Result<(Arc<ClusterDiscovery>, bool), IpcError> {
    {
        let mut cache = state.discovery.lock().await;
        let now = Instant::now();
        let force = refresh && cache.try_force_refresh(cluster_id, now);
        if !force && let Some(value) = cache.get(cluster_id, conn, now) {
            return Ok((value, true));
        }
    }
    let value = fetch_and_cache(state, cluster_id, conn).await?;
    Ok((value, false))
}

/// Run discovery without holding any lock; insert into the cache on success
/// only (on error the cache is left as is).
async fn fetch_and_cache(
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
    conn: &Arc<ClusterConnection>,
) -> Result<Arc<ClusterDiscovery>, IpcError> {
    let discovery = k8x_kube::discovery::discover(conn, DISCOVERY_TIMEOUT)
        .await
        .map_err(IpcError::from)?;
    let value = Arc::new(discovery);
    state
        .discovery
        .lock()
        .await
        .insert(cluster_id, conn, Instant::now(), value.clone());
    Ok(value)
}
