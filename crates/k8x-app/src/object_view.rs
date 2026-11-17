//! Generic object view + events IPC (CS-21 slice 21-2b, Zone B). Domain logic
//! and wire shapes live in `k8x_kube::object_view` (tested there — this crate
//! has no test target, tauri#14580); this file is glue only.
//!
//! Rules:
//! - validate FIRST (`clusterId`, `target.validate()`), before any lock or
//!   network;
//! - the connection is `state.connections[clusterId]` — the same window-bound
//!   path as `resource_manifest_view` (DECISIONS #34): no context parameter,
//!   never a new client, never auto-connect;
//! - `resource_object_events` takes the event `kind` ONLY from discovery
//!   (`AppState.discovery` → `ApiResourceInfo.kind`, a cache miss runs one
//!   discovery); a GVR missing from discovery is a static error. The object
//!   is NEVER read to learn its kind (a Secret must not be fetched for this);
//! - read-only; no tracing of bodies, values or event text.

use std::sync::Arc;
use std::time::Instant;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ClusterDiscovery, DISCOVERY_TIMEOUT};
use k8x_kube::events::ResourceEvents;
use k8x_kube::manifest::{MAX_CLUSTER_ID_CHARS, ResourceRef};
use k8x_kube::object_view::{OBJECT_EVENTS_TIMEOUT, OBJECT_VIEW_TIMEOUT, ObjectView};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// GET one object of any GVR as masked, capped, compact JSON.
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected), [`IpcError::K8s`] (RBAC `get`, not found, too large, timeout).
#[tauri::command]
#[specta::specta]
pub async fn resource_object_view(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<ObjectView, IpcError> {
    validate_cluster_id(&cluster_id)?;
    target.validate().map_err(IpcError::from)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::object_view::view_object(&conn, &target, OBJECT_VIEW_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// Events of one object of any GVR (cluster-scoped included). The event
/// `kind` is derived server-side from discovery, never from the UI.
///
/// # Errors
/// As [`resource_object_view`]; a GVR unknown to discovery is
/// [`IpcError::NotFound`].
#[tauri::command]
#[specta::specta]
pub async fn resource_object_events(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    target: ResourceRef,
) -> Result<ResourceEvents, IpcError> {
    validate_cluster_id(&cluster_id)?;
    target.validate().map_err(IpcError::from)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let discovery = discovery_for(&state, &cluster_id, &conn).await?;
    let kind = discovery
        .resources
        .iter()
        .find(|r| r.group == target.group && r.version == target.version && r.resource == target.resource)
        .map(|r| r.kind.clone())
        .ok_or_else(|| IpcError::NotFound {
            message: "resource type not found in cluster discovery — refresh the resource list and retry"
                .to_owned(),
        })?;
    k8x_kube::object_view::object_events(&conn, &target, &kind, OBJECT_EVENTS_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/// `clusterId` is an opaque context name: non-blank and bounded in chars.
fn validate_cluster_id(cluster_id: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() || cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(IpcError::Invalid {
            message: "`clusterId` must be non-blank and at most 253 characters".to_owned(),
        });
    }
    Ok(())
}

/// Clone the connection `Arc` and release the lock before any network call.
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

/// Cached discovery of this connection, or one fresh run (no lock held across
/// the network call; inserted into the cache on success only).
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
