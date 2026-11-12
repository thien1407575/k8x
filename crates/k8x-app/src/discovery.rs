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
//! 3. `!refresh` ⇒ `state.discovery` `get(id, &conn, Instant::now())` hit ⇒
//!    return a clone (lock released before returning).
//! 4. Miss or `refresh` ⇒ `k8x_kube::discovery::discover(&conn, DISCOVERY_TIMEOUT)`
//!    **without holding any lock**; on success `insert` (same `conn`) and
//!    return; on error return it (`IpcError::from`) and leave the cache as is.
//!
//! `resource_list_table(request)`:
//! 1. `k8x_kube::table::validate_table_request` ⇒ `Invalid`.
//! 2. Connection as above (`NotFound`).
//! 3. Discovery as in `resource_discover` with `refresh = false`.
//! 4. `k8x_kube::table::list_table(&conn, &discovery, &request, TABLE_TIMEOUT)`.
//!    If it fails with `K8s { code: NotFound, reason: "resource type not
//!    found" }` **and** step 3 was a cache hit ⇒ run discovery once more
//!    (refresh, insert) and retry `list_table` once (a CRD installed after the
//!    cached run). Never more than one retry.
//!
//! No `tracing` of names, selectors, continue tokens or bodies.

use k8x_kube::discovery::ClusterDiscovery;
use k8x_kube::table::{ResourceTablePage, TableListRequest};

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
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    refresh: bool,
) -> Result<ClusterDiscovery, IpcError> {
    // STUB (CS-13a-1 [red]) — implementer replaces the body.
    let _ = (&state, cluster_id, refresh);
    Err(IpcError::Invalid {
        message: "resource_discover: not implemented".to_owned(),
    })
}

/// One page of the server-side table of any listable GVR.
///
/// # Errors
/// `Invalid` / `NotFound` / `K8s` (see `k8x_kube::table::list_table`).
#[tauri::command]
#[specta::specta]
pub async fn resource_list_table(
    state: tauri::State<'_, AppState>,
    request: TableListRequest,
) -> Result<ResourceTablePage, IpcError> {
    // STUB (CS-13a-1 [red]) — implementer replaces the body.
    let _ = (&state, request);
    Err(IpcError::Invalid {
        message: "resource_list_table: not implemented".to_owned(),
    })
}
