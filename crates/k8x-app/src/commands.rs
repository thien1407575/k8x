//! Tauri IPC commands (CS-05, Zone B).
//!
//! Command names are a frozen contract (design.md C2) — the generated TS
//! bindings (`just gen-types`) must not drift.
//!
//! Rules (ARCHITECTURE §5.1): validate every untrusted webview argument at
//! this boundary (empty/oversized → [`IpcError::Invalid`], naming the field);
//! no domain logic here — delegate to `k8x-kube`; a `cluster_id` must already
//! be connected ([`IpcError::NotFound`]) — commands never auto-connect.

use std::sync::Arc;
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::kubeconfig::{self, ContextInfo};
use k8x_kube::resources::{self, ListRequest, PodRow};
use serde::Serialize;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Connected-cluster summary sent to the UI (no credentials, no client data).
#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ClusterDto {
    pub id: String,
    pub context_name: String,
    pub default_namespace: String,
}

/// Boundary caps for untrusted IPC args (design.md threat model;
/// ipc-contract §8.3): context/namespace names are ≤253 chars (RFC 1123
/// label ceiling), label selectors ≤4 KB.
const MAX_CONTEXT_LEN: usize = 253;
const MAX_SELECTOR_LEN: usize = 4096;

/// Upper bound for one list call (kube 5 has no default read timeout;
/// DEV-WORKFLOW §4.2 — timeouts + resource limits).
const LIST_TIMEOUT: Duration = Duration::from_secs(30);

fn validate_arg(value: &str, field: &str, max_len: usize) -> Result<(), IpcError> {
    if value.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: format!("`{field}` must not be empty — provide a value and retry"),
        });
    }
    if value.chars().count() > max_len {
        return Err(IpcError::Invalid {
            message: format!("`{field}` is too long (max {max_len} chars) — shorten the value and retry"),
        });
    }
    Ok(())
}

fn dto(conn: &ClusterConnection) -> ClusterDto {
    ClusterDto {
        id: conn.cluster_id().as_str().to_owned(),
        context_name: conn.cluster_id().as_str().to_owned(),
        default_namespace: conn.default_namespace().to_owned(),
    }
}

/// List kubeconfig contexts (merged KUBECONFIG, kubectl parity).
///
/// # Errors
/// [`IpcError::Auth`]/[`IpcError::Config`] when the kubeconfig cannot be read.
#[tauri::command]
#[specta::specta]
pub async fn cluster_list_contexts() -> Result<Vec<ContextInfo>, IpcError> {
    kubeconfig::list_contexts().map_err(IpcError::from)
}

/// Connect to a context (`None` = kubeconfig current-context) and register
/// the connection in app state.
///
/// # Errors
/// [`IpcError::Invalid`] on a bad `context` argument; [`IpcError::Auth`] when
/// the context is missing or credentials fail.
#[tauri::command]
#[specta::specta]
pub async fn cluster_connect(
    state: tauri::State<'_, AppState>,
    context: Option<String>,
) -> Result<ClusterDto, IpcError> {
    if let Some(name) = context.as_deref() {
        validate_arg(name, "context", MAX_CONTEXT_LEN)?;
    }
    let conn = ClusterConnection::connect(context.as_deref())
        .await
        .map_err(IpcError::from)?;
    let result = dto(&conn);
    state
        .connections
        .lock()
        .await
        .insert(result.id.clone(), Arc::new(conn));
    Ok(result)
}

/// Drop a connection (webview-side "disconnect"; sessions are Rust-owned).
///
/// # Errors
/// [`IpcError::Invalid`] on an empty id; [`IpcError::NotFound`] when the
/// cluster is not connected.
#[tauri::command]
#[specta::specta]
pub async fn cluster_disconnect(
    state: tauri::State<'_, AppState>,
    cluster_id: String,
) -> Result<(), IpcError> {
    validate_arg(&cluster_id, "cluster_id", MAX_CONTEXT_LEN)?;
    let removed = state.connections.lock().await.remove(&cluster_id);
    if removed.is_none() {
        return Err(IpcError::NotFound {
            message: format!("cluster `{cluster_id}` is not connected"),
        });
    }
    Ok(())
}

/// Snapshot of currently connected clusters — **infallible** by contract
/// (design.md frozen, feature B10: no `Result`; reading an in-memory
/// snapshot cannot fail).
///
/// Note: the design.md sketch shows `state: tauri::State<'_, AppState>`, but
/// tauri 2 rejects async commands that take references without returning
/// `Result` (`AsyncCommandMustReturnResult`). `AppHandle` is the owned,
/// wire-identical injection mechanism — same command name, no arguments,
/// plain `Vec<ClusterDto>` return (bindings: `Promise<ClusterDto[]>`).
#[tauri::command]
#[specta::specta]
pub async fn cluster_list(app: tauri::AppHandle) -> Vec<ClusterDto> {
    use tauri::Manager as _;
    let state = app.state::<AppState>();
    state.connections.lock().await.values().map(|c| dto(c)).collect()
}

/// List pods of a connected cluster (`namespace` `None` → context default).
///
/// The state lock is released before the API call (a hung API server or
/// exec plugin must not block other commands) and the call is bounded by
/// [`LIST_TIMEOUT`].
///
/// # Errors
/// [`IpcError::Invalid`] on bad arguments; [`IpcError::NotFound`] when the
/// cluster is not connected; [`IpcError::K8s`] on API failures (RBAC hint).
#[tauri::command]
#[specta::specta]
pub async fn resource_list_pods(
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: Option<String>,
    label_selector: Option<String>,
) -> Result<Vec<PodRow>, IpcError> {
    validate_arg(&cluster_id, "cluster_id", MAX_CONTEXT_LEN)?;
    if let Some(ns) = namespace.as_deref() {
        // RFC 1123 label: the value ends up in the API URL path unencoded.
        resources::validate_namespace(ns).map_err(IpcError::from)?;
    }
    if let Some(sel) = label_selector.as_deref() {
        validate_arg(sel, "label_selector", MAX_SELECTOR_LEN)?;
    }

    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: format!("cluster `{cluster_id}` is not connected"),
        })?;

    let request = ListRequest {
        namespace,
        all_namespaces: false,
        label_selector,
        field_selector: None,
        limit: None,
    };
    match tokio::time::timeout(LIST_TIMEOUT, resources::list_pod_rows(&conn, &request)).await {
        Ok(result) => result.map_err(IpcError::from),
        Err(_elapsed) => Err(IpcError::from(K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "timeout".to_owned(),
            hint: format!(
                "no response from the API server within {}s — check VPN/proxy, cluster health, \
                 or a pending exec-plugin login, then Refresh",
                LIST_TIMEOUT.as_secs()
            ),
        })),
    }
}

/// Subscribe to live pod rows (CS-06). Rows arrive as `watch-batch` events
/// emitted to the invoking window; the initial list is part of the stream
/// (`resyncStart` … `resyncDone`) — no separate `resource_list_pods` call.
///
/// Validation (boundary, untrusted — all fields of [`crate::watch::WatchPodsRequest`]): `cluster_id` non-empty ≤253;
/// `namespace` RFC 1123 (`validate_namespace`); `namespace` with
/// `all_namespaces = true` → `invalid`; selectors via `validate_selector`
/// (blank/oversized/control chars → `invalid`; the UI sends `null`, never "").
/// Cluster must be connected (`notFound`, never auto-connect). Per-cluster
/// subscription cap → `invalid`.
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`] synchronously; API errors
/// arrive later as `status: failed` in the event stream.
#[tauri::command]
#[specta::specta]
pub async fn resource_watch_pods(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: crate::watch::WatchPodsRequest,
) -> Result<crate::watch::WatchHandle, IpcError> {
    let _ = (window, state, request);
    Err(IpcError::Invalid {
        message: "resource_watch_pods: not implemented (CS-06 stub)".to_owned(),
    })
}

/// Unsubscribe (idempotent: unknown/ended id → `Ok(())`). Aborts the Rust
/// watch task; no further `watch-batch` for that id after this returns
/// (except at most one already-queued batch — the UI ignores unknown ids).
///
/// # Errors
/// [`IpcError::Invalid`] on an empty/oversized id.
#[tauri::command]
#[specta::specta]
pub async fn resource_unwatch(
    state: tauri::State<'_, AppState>,
    subscription_id: String,
) -> Result<(), IpcError> {
    let _ = (state, subscription_id);
    Err(IpcError::Invalid {
        message: "resource_unwatch: not implemented (CS-06 stub)".to_owned(),
    })
}
