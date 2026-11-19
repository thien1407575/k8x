//! Kind-schema IPC (CS-13 slice 13-3, Zone B). Frozen contract:
//! openspec/changes/cs-13-monaco-schema/design.md §4 — the wire shape is
//! `k8x_kube::openapi::KindSchema`; the boundary decision (GVR validation +
//! Secrets refusal) is the pure `k8x_kube::openapi::schema_gate`, tested in
//! `crates/k8x-kube/tests/schema_gate.rs` (this crate has no test target,
//! tauri#14580). This file is glue only.
//!
//! Rules:
//! - validate FIRST (`clusterId`, `schema_gate`), before any lock or network;
//! - the connection is `state.connections[clusterId]` — the same window-bound
//!   path as `resource_manifest_view` (DECISIONS #34, CS-23 F1): the client
//!   id is only a claim, never a context parameter, never a new client, never
//!   auto-connect;
//! - core `v1/secrets` is refused with a static `Unavailable{KindNotFound}`
//!   wire BEFORE any connection/discovery/fetch (T6: no schema for Secrets);
//! - the kind comes ONLY from the discovery cache (`refresh = false`; a cache
//!   miss runs discovery once) — never from the UI, never from an object read;
//!   a GVR unknown to discovery is `Unavailable{KindNotFound}` (Q5: the editor
//!   never needs an error path);
//! - `fetch_kind_schema` folds Forbidden/NotFound/timeout/over-cap into static
//!   `Unavailable`/`TooLarge` results; only transport/parse failures are `Err`;
//! - tracing: cluster id, GVR and outcome status only — never schema text,
//!   document bodies, URLs or tokens.

use std::sync::Arc;
use std::time::Instant;

use k8x_core::echo::not_connected_message;
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ClusterDiscovery, DISCOVERY_TIMEOUT};
use k8x_kube::manifest::MAX_CLUSTER_ID_CHARS;
use k8x_kube::openapi::{
    KindSchema, SCHEMA_TIMEOUT, SchemaGate, SchemaReason, SchemaStatus, fetch_kind_schema, kind_for_gvr,
    schema_gate,
};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Self-contained, bounded JSON Schema of the kind behind one GVR, for the
/// manifest editor's validation/completion (advisory only — the server
/// dry-run stays authoritative).
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected), [`IpcError::K8s`] (transport/parse failures of the fetch).
#[tauri::command]
#[specta::specta]
pub async fn resource_schema(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    group: String,
    version: String,
    resource: String,
) -> Result<KindSchema, IpcError> {
    // --- boundary validation (untrusted; before any lock/network) ---
    validate_cluster_id(&cluster_id)?;
    let gate = schema_gate(&group, &version, &resource).map_err(IpcError::from)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let schema = match gate {
        // T6: static refusal — no connection lookup, no discovery, no fetch.
        SchemaGate::Refuse(refusal) => refusal,
        SchemaGate::Fetch => {
            let conn = connected(&state, &cluster_id).await?;
            let discovery = discovery_for(&state, &cluster_id, &conn).await?;
            match kind_for_gvr(&discovery, &group, &version, &resource) {
                Some(kind) => fetch_kind_schema(&conn, &group, &version, kind, SCHEMA_TIMEOUT)
                    .await
                    .map_err(IpcError::from)?,
                // Unknown GVR: a static unavailable, never a blocking error
                // (Q5) and never an echo of cluster-supplied text (T8).
                None => KindSchema {
                    status: SchemaStatus::Unavailable,
                    reason: Some(SchemaReason::KindNotFound),
                    schema_json: None,
                    crd: false,
                    group,
                    version,
                    kind: String::new(),
                },
            }
        }
    };
    tracing::debug!(
        cluster = %cluster_id,
        group = %schema.group,
        version = %schema.version,
        resource = %resource,
        status = ?schema.status,
        "kind schema"
    );
    Ok(schema)
}

// ---------------------------------------------------------------------------
// Private helpers (same shapes as object_view.rs / discovery.rs)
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

/// Cached discovery of this connection (`refresh = false`), or one fresh run
/// on a cache miss. No lock is held across the network call; the cache is
/// updated on success only.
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
