//! Pod (CS-17) and node (CS-29a) resource usage commands (Zone B) —
//! request/response only.
//!
//! Contract (openspec/changes/cs-17-pod-metrics/design.md — frozen; tests
//! `crates/k8x-core/tests/wire_metrics.rs`):
//! - no task, no event, no state: like `cluster_server_version`, nothing to
//!   clean up on window reload/close or disconnect. Refresh cadence is a UI
//!   concern (floor 15 s, no stacking — `ui/src/lib/metrics/usage.ts`).
//! - validate → clone `Arc<ClusterConnection>` and **release the lock** before
//!   any network call (`NotFound`, never auto-connect) → delegate to
//!   `k8x_kube::metrics` with `USAGE_TIMEOUT` → `IpcError::from`.
//! - validation messages name the field (`clusterId`, `namespace`, `pod`,
//!   `allNamespaces`, `labelSelector`) and echo at most 64 chars of the input,
//!   escaped with `char::escape_default`; order clusterId → namespace → pod
//!   (list: clusterId → allNamespaces/namespace → labelSelector).

use std::sync::Arc;

use k8x_core::echo::{escaped_preview, not_connected_message};
use k8x_kube::client::ClusterConnection;
use k8x_kube::metrics::{PodUsage, PodUsageList, USAGE_TIMEOUT};
use k8x_kube::node_metrics::NodeUsageList;
use k8x_kube::prometheus::{HISTORY_TIMEOUT, MAX_WORKLOAD_PODS, PromDiscovery, PromHistory};
use serde::Deserialize;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Longest cluster id (kubeconfig context name) accepted.
pub const MAX_CLUSTER_ID_LEN: usize = 253;

/// Arguments of `resource_pod_usage_list`.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodUsageListRequest {
    pub cluster_id: String,
    /// `None` + `all_namespaces == false` → the connection's default namespace.
    pub namespace: Option<String>,
    /// `true` requires `namespace == None` (else `Invalid` naming `allNamespaces`).
    pub all_namespaces: bool,
    pub label_selector: Option<String>,
}

/// Boundary validation of `resource_pod_usage` (pure).
///
/// - `clusterId` blank or > [`MAX_CLUSTER_ID_LEN`] chars → `Invalid` containing `clusterId`;
/// - `namespace` not a DNS-1123 label (`""`, `"*"`, upper case, `/`, > 63) → `Invalid` containing `namespace`;
/// - `pod` not a DNS-1123 subdomain (> 253, `..`, `?`, upper case) → `Invalid` containing `pod`.
///
/// # Errors
/// [`IpcError::Invalid`] as above.
pub fn validate_usage_args(cluster_id: &str, namespace: &str, pod: &str) -> Result<(), IpcError> {
    validate_cluster_id(cluster_id)?;
    if !is_dns1123_label(namespace) {
        return Err(invalid(
            "namespace",
            "must be a DNS-1123 label: lowercase letters/digits or '-', first/last char alphanumeric, max 63 chars",
            namespace,
        ));
    }
    if !is_dns1123_subdomain(pod) {
        return Err(invalid(
            "pod",
            "must be a DNS-1123 subdomain: lowercase letters/digits, '-' or '.', first/last char alphanumeric, max 253 chars",
            pod,
        ));
    }
    Ok(())
}

/// Boundary validation of `resource_pod_usage_list` (pure).
///
/// - `clusterId` as in [`validate_usage_args`];
/// - `allNamespaces && namespace.is_some()` → `Invalid` containing `allNamespaces`;
/// - `namespace` (when present) not a DNS-1123 label → `Invalid` containing `namespace`;
/// - `labelSelector` (when present) blank, > 4096 bytes or with control chars → `Invalid` containing `labelSelector`.
///
/// # Errors
/// [`IpcError::Invalid`] as above.
pub fn validate_usage_list_request(request: &PodUsageListRequest) -> Result<(), IpcError> {
    validate_cluster_id(&request.cluster_id)?;
    if request.all_namespaces && request.namespace.is_some() {
        return Err(IpcError::Invalid {
            message: "`allNamespaces` cannot be combined with `namespace` — pick one and retry".to_owned(),
        });
    }
    if let Some(ns) = &request.namespace
        && !is_dns1123_label(ns)
    {
        return Err(invalid(
            "namespace",
            "must be a DNS-1123 label: lowercase letters/digits or '-', first/last char alphanumeric, max 63 chars",
            ns,
        ));
    }
    if let Some(sel) = &request.label_selector {
        if sel.trim().is_empty() {
            return Err(invalid("labelSelector", "must not be empty", sel));
        }
        if sel.len() > MAX_LABEL_SELECTOR_BYTES {
            return Err(invalid("labelSelector", "is too long (max 4096 bytes)", sel));
        }
        if sel.chars().any(char::is_control) {
            return Err(invalid(
                "labelSelector",
                "must not contain control characters",
                sel,
            ));
        }
    }
    Ok(())
}

/// Usage of one pod for the inspector (spec requests/limits + metrics-server sample).
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_usage(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodUsage, IpcError> {
    validate_usage_args(&cluster_id, &namespace, &pod)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::metrics::pod_usage(&conn, &namespace, &pod, USAGE_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// Usage totals for the pods table (metrics-server only).
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_usage_list(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: PodUsageListRequest,
) -> Result<PodUsageList, IpcError> {
    validate_usage_list_request(&request)?;
    // CS-23 F1: resolve the claim against this window's binding first.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    // `all_namespaces` → every namespace (`None`); otherwise the explicit
    // namespace, falling back to the connection's default when absent.
    let namespace = if request.all_namespaces {
        None
    } else {
        Some(
            request
                .namespace
                .as_deref()
                .unwrap_or_else(|| conn.default_namespace()),
        )
    };
    k8x_kube::metrics::pod_usage_list(&conn, namespace, request.label_selector.as_deref(), USAGE_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/// Longest `labelSelector` accepted at the boundary (bytes). The full selector
/// grammar is re-checked in `k8x-kube` (`pod_table::validate_selector`).
const MAX_LABEL_SELECTOR_BYTES: usize = 4096;

/// `clusterId` is an opaque context name (not a DNS name): non-blank and
/// bounded in chars. Checked before every other field.
fn validate_cluster_id(cluster_id: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "`clusterId` must not be empty — connect to a cluster first".to_owned(),
        });
    }
    if cluster_id.chars().count() > MAX_CLUSTER_ID_LEN {
        return Err(invalid("clusterId", "is too long (max 253 chars)", cluster_id));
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

/// An `Invalid` naming the field, with a bounded, escaped echo of the input.
fn invalid(field: &str, rule: &str, value: &str) -> IpcError {
    IpcError::Invalid {
        message: format!(
            "`{field}` {rule} — got `{}`; fix the value and retry",
            escaped_preview(value)
        ),
    }
}

/// DNS-1123 label: ≤63 bytes, `[a-z0-9-]`, first/last char alphanumeric.
/// Mirrors `k8x-kube`'s `pub(crate)` check (not reachable across crates).
fn is_dns1123_label(s: &str) -> bool {
    let lc_alnum = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 63
        && lc_alnum(&b[0])
        && lc_alnum(&b[b.len() - 1])
        && b.iter().all(|c| lc_alnum(c) || *c == b'-')
}

/// DNS-1123 subdomain: ≤253 bytes, dot-separated DNS-1123 labels.
fn is_dns1123_subdomain(s: &str) -> bool {
    !s.is_empty() && s.len() <= 253 && s.split('.').all(is_dns1123_label)
}

// ---------------------------------------------------------------------------
// CS-29a - node usage (design.md 29a; tests
// `crates/k8x-core/tests/wire_node_metrics.rs` + `window_f1_guard.rs`).
// Same shape as the pod commands above: validate -> resolve_cluster (CS-23
// F1) -> connected() (never auto-connect) -> k8x_kube::node_metrics.
// ---------------------------------------------------------------------------

/// Boundary validation of `resource_node_usage_list` (pure): `clusterId`
/// blank or > [`MAX_CLUSTER_ID_LEN`] chars -> `Invalid` containing `clusterId`.
///
/// # Errors
/// [`IpcError::Invalid`] as above.
pub fn validate_node_usage_args(cluster_id: &str) -> Result<(), IpcError> {
    validate_cluster_id(cluster_id)
}

/// Node usage totals for the Nodes table (CS-29a, metrics-server only).
///
/// A metrics failure is NOT an error: it arrives as
/// `state.state === "unavailable"` with the node rows still listed; only a
/// failing Node list rejects (see `k8x_kube::node_metrics::node_usage_list`).
#[tauri::command]
#[specta::specta]
pub async fn resource_node_usage_list(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
) -> Result<NodeUsageList, IpcError> {
    validate_node_usage_args(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::node_metrics::node_usage_list(&conn, USAGE_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

// ---------------------------------------------------------------------------
// CS-32 32-2 - Prometheus history (design.md §2; tests
// `crates/k8x-core/tests/wire_prometheus.rs` + `window_f1_guard.rs`).
// ---------------------------------------------------------------------------

/// Arguments of `resource_pod_history`.
#[derive(Debug, Clone, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodHistoryRequest {
    pub cluster_id: String,
    /// `namespace/service:port` (session-only in the UI; validated again here).
    pub target: String,
    pub request: k8x_kube::prometheus::HistoryRequest,
}

/// Pod names with duplicates removed, first occurrence kept (g2-review N2).
#[must_use]
pub fn dedupe_pods(pods: &[String]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    pods.iter().filter(|p| seen.insert(p.as_str())).cloned().collect()
}

/// Boundary validation of `resource_pod_history` (pure).
///
/// # Errors
/// [`IpcError::Invalid`] naming `clusterId`, `target`, `namespace`, `pods` or `pod`.
pub fn validate_pod_history_request(r: &PodHistoryRequest) -> Result<(), IpcError> {
    validate_cluster_id(&r.cluster_id)?;
    // design-review C5: the target is named but never echoed.
    if k8x_kube::prometheus::parse_target(&r.target).is_err() {
        return Err(IpcError::Invalid {
            message: "`target` must be `namespace/service:port` — DNS-1123 namespace, DNS-1035 \
                      service name, port 1-65535 or an IANA service name; fix the value and retry"
                .to_owned(),
        });
    }
    let selector = &r.request.selector;
    if !is_dns1123_label(&selector.namespace) {
        return Err(invalid(
            "namespace",
            "must be a DNS-1123 label: lowercase letters/digits or '-', first/last char alphanumeric, max 63 chars",
            &selector.namespace,
        ));
    }
    // Duplicates collapse first (g2-review N2): 33 copies of one pod are one pod.
    let pods = dedupe_pods(&selector.pods);
    if pods.is_empty() || pods.len() > MAX_WORKLOAD_PODS {
        return Err(IpcError::Invalid {
            message: format!("`pods` must list 1 to {MAX_WORKLOAD_PODS} distinct pods of one namespace"),
        });
    }
    for pod in &pods {
        if !is_dns1123_subdomain(pod) {
            return Err(invalid(
                "pod",
                "must be a DNS-1123 subdomain: lowercase letters/digits, '-' or '.', first/last char alphanumeric, max 253 chars",
                pod,
            ));
        }
    }
    Ok(())
}

/// Discover Prometheus Services in the window's cluster (CS-32, read-only).
///
/// A failing Service list is NOT an error: it arrives as
/// `state.state === "unavailable"` with a static hint.
#[tauri::command]
#[specta::specta]
pub async fn prometheus_discover(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
) -> Result<PromDiscovery, IpcError> {
    validate_cluster_id(&cluster_id)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    k8x_kube::prometheus::discover_prometheus(&conn, HISTORY_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// Prometheus history / throttling of one pod or a workload's pods (CS-32).
///
/// A Prometheus/proxy failure is NOT an error: it arrives as
/// `state.state === "unavailable"`; only invalid arguments reject.
#[tauri::command]
#[specta::specta]
pub async fn resource_pod_history(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: PodHistoryRequest,
) -> Result<PromHistory, IpcError> {
    validate_pod_history_request(&request)?;
    // CS-23 F1: resolve the claim against this window's binding first.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &request.cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let target = k8x_kube::prometheus::parse_target(&request.target).map_err(IpcError::from)?;
    let mut history = request.request;
    history.selector.pods = dedupe_pods(&history.selector.pods);
    k8x_kube::prometheus::fetch_history(&conn, &target, &history, HISTORY_TIMEOUT)
        .await
        .map_err(IpcError::from)
}
