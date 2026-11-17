//! Inspector IPC (CS-08a, Zone B) — read-only pod describe.
//!
//! Contract (openspec/changes/cs-08a-row-keys-describe/design.md §Rust —
//! frozen; wire tests `crates/k8x-core/tests/wire_describe.rs`):
//!
//! - [`validate_describe_args`] (pure, boundary): `clusterId` empty /
//!   whitespace-only / > 253 chars → [`IpcError::Invalid`] whose message
//!   contains `clusterId`; `namespace` not a DNS-1123 label (≤ 63, so `"*"`
//!   and `""` are invalid) → `Invalid` containing `namespace`; `pod` not a
//!   DNS-1123 subdomain (≤ 253) → `Invalid` containing `pod`. Checked in
//!   that order; the message never echoes more than 64 chars of the input,
//!   escaped (`char::escape_default`).
//! - [`resource_describe_pod`]: `validate_describe_args` → clone the
//!   connection `Arc` (`NotFound` when not connected — never auto-connect)
//!   and release the lock → `k8x_kube::describe::describe_pod(conn, ns, pod,
//!   DESCRIBE_TIMEOUT)` → `IpcError::from`. Request/response only: no task,
//!   no event, no state, nothing to clean up on window reload. No `tracing`
//!   of names or payloads.

use k8x_core::echo::{escaped_preview, not_connected_message};
use k8x_kube::describe::{DESCRIBE_TIMEOUT, PodDescribe};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// `clusterId` is an opaque context/ARN string — only length/emptiness checked.
const MAX_CLUSTER_ID_CHARS: usize = 253;

/// Boundary validation for `resource_describe_pod` (module contract).
///
/// Checked in order `clusterId` → `namespace` → `pod`; the message names the
/// offending field and echoes at most [`k8x_core::echo::MAX_ECHO_CHARS`] chars
/// of the input, escaped (`char::escape_default`) — never raw control/bidi chars.
///
/// # Errors
/// [`IpcError::Invalid`] naming the offending field.
pub fn validate_describe_args(cluster_id: &str, namespace: &str, pod: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "clusterId must not be empty — provide a cluster id and retry".to_owned(),
        });
    }
    if cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(IpcError::Invalid {
            message: format!(
                "clusterId is too long (max {MAX_CLUSTER_ID_CHARS} chars) — shorten the value and retry"
            ),
        });
    }
    if !is_dns1123_label(namespace) {
        return Err(IpcError::Invalid {
            message: format!(
                "namespace \"{}\" is invalid: must be a DNS-1123 label (lowercase letters/digits or '-', start/end alphanumeric, max 63 chars)",
                escaped_preview(namespace)
            ),
        });
    }
    if !is_dns1123_subdomain(pod) {
        return Err(IpcError::Invalid {
            message: format!(
                "pod \"{}\" is invalid: must be a DNS-1123 subdomain (lowercase letters/digits, '-' or '.', labels start/end alphanumeric, max 253 chars)",
                escaped_preview(pod)
            ),
        });
    }
    Ok(())
}

/// Describe one pod of a connected cluster (read-only `GET pod`).
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`]; [`IpcError::K8s`] on API,
/// transport, timeout or decode failures (sanitized, never a body).
#[tauri::command]
#[specta::specta]
pub async fn resource_describe_pod(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodDescribe, IpcError> {
    validate_describe_args(&cluster_id, &namespace, &pod)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    // Clone the Arc and release the lock BEFORE the network call (a hung API
    // server must not block other commands). Not connected → NotFound; never
    // auto-connect. Request/response only: no task/event/state to clean up.
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;
    k8x_kube::describe::describe_pod(&conn, &namespace, &pod, DESCRIBE_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// DNS-1123 label: ≤63 bytes, `[a-z0-9-]`, first/last char alphanumeric.
/// (k8x-kube's copy is `pub(crate)`; the IPC boundary keeps its own.)
fn is_dns1123_label(s: &str) -> bool {
    let lc_alnum = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let b = s.as_bytes();
    !b.is_empty()
        && b.len() <= 63
        && lc_alnum(&b[0])
        && lc_alnum(&b[b.len() - 1])
        && b.iter().all(|c| lc_alnum(c) || *c == b'-')
}

/// DNS-1123 subdomain: ≤253 bytes total, dot-separated non-empty labels of
/// `[a-z0-9-]` starting/ending alphanumeric. The per-label 63-byte cap is NOT
/// enforced here (the whole name is bounded by 253); `describe_pod` re-checks
/// the strict rule before any request (defense in depth).
fn is_dns1123_subdomain(s: &str) -> bool {
    !s.is_empty() && s.len() <= 253 && s.split('.').all(is_dns1123_label_chars)
}

/// Like [`is_dns1123_label`] but without the 63-byte cap (subdomain labels are
/// bounded by the total 253 instead).
fn is_dns1123_label_chars(s: &str) -> bool {
    let lc_alnum = |c: &u8| c.is_ascii_lowercase() || c.is_ascii_digit();
    let b = s.as_bytes();
    !b.is_empty()
        && lc_alnum(&b[0])
        && lc_alnum(&b[b.len() - 1])
        && b.iter().all(|c| lc_alnum(c) || *c == b'-')
}

// ---------------------------------------------------------------------------
// CS-08b-1 — `resource_events` (openspec/changes/cs-08b-inspector-events/
// design.md §Rust — frozen; wire tests `crates/k8x-core/tests/wire_events.rs`)
// ---------------------------------------------------------------------------

/// The only `kind` accepted by [`resource_events`] in CS-08b-1 (generic-ready
/// shape; new kinds are additive).
pub const EVENTS_KIND_POD: &str = "Pod";

/// Boundary validation for `resource_events` (frozen contract).
///
/// Checked in order `clusterId` → `namespace` → `kind` → `name`:
/// `clusterId` empty / whitespace-only / > 253 chars → `Invalid` containing
/// `clusterId`; `namespace` not a DNS-1123 label → `Invalid` containing
/// `namespace`; `kind` other than [`EVENTS_KIND_POD`] (exact, case-sensitive)
/// → `Invalid` containing `kind`; `name` not a DNS-1123 subdomain → `Invalid`
/// containing `name`. Same echo rule as [`validate_describe_args`] (≤ 64
/// chars, `char::escape_default`).
///
/// # Errors
/// [`IpcError::Invalid`] naming the offending field.
pub fn validate_events_args(
    cluster_id: &str,
    namespace: &str,
    kind: &str,
    name: &str,
) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() {
        return Err(IpcError::Invalid {
            message: "clusterId must not be empty — provide a cluster id and retry".to_owned(),
        });
    }
    if cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
        return Err(IpcError::Invalid {
            message: format!(
                "clusterId is too long (max {MAX_CLUSTER_ID_CHARS} chars) — shorten the value and retry"
            ),
        });
    }
    if !is_dns1123_label(namespace) {
        return Err(IpcError::Invalid {
            message: format!(
                "namespace \"{}\" is invalid: must be a DNS-1123 label (lowercase letters/digits or '-', start/end alphanumeric, max 63 chars)",
                escaped_preview(namespace)
            ),
        });
    }
    if kind != EVENTS_KIND_POD {
        return Err(IpcError::Invalid {
            message: format!(
                "kind \"{}\" is not supported: only \"{EVENTS_KIND_POD}\" is accepted in this version",
                escaped_preview(kind)
            ),
        });
    }
    if !is_dns1123_subdomain(name) {
        return Err(IpcError::Invalid {
            message: format!(
                "name \"{}\" is invalid: must be a DNS-1123 subdomain (lowercase letters/digits, '-' or '.', labels start/end alphanumeric, max 253 chars)",
                escaped_preview(name)
            ),
        });
    }
    Ok(())
}

/// Events whose `involvedObject` is `kind/name` in `namespace` (read-only list).
///
/// `validate_events_args` → clone the connection `Arc` (`NotFound` when not
/// connected — never auto-connect) and release the lock →
/// `k8x_kube::events::pod_events(conn, ns, name, EVENTS_TIMEOUT)` →
/// `IpcError::from`. Request/response only: no task/event/state; no
/// `tracing` of names or payloads.
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`]; [`IpcError::K8s`] on API,
/// transport, timeout, size or decode failures (static, never a body).
#[tauri::command]
#[specta::specta]
pub async fn resource_events(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    kind: String,
    name: String,
) -> Result<k8x_kube::events::ResourceEvents, IpcError> {
    // CS-08b-1: validate → clone the connection Arc and release the lock
    // BEFORE the network call (a hung API server must not block other
    // commands). Not connected → NotFound; never auto-connect. Request/response
    // only: no task/event/state to clean up. `kind` is validated to "Pod" above,
    // so the pod events path is the only one (new kinds are additive).
    validate_events_args(&cluster_id, &namespace, &kind, &name)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;
    k8x_kube::events::pod_events(&conn, &namespace, &name, k8x_kube::events::EVENTS_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

// ---------------------------------------------------------------------------
// CS-08b-2 — `resource_describe_pod_spec` (openspec/changes/cs-08b-2-pod-spec/
// design.md §Rust — frozen; acceptance tests `crates/k8x-kube/tests/pod_spec.rs`
// + `crates/k8x-core/tests/wire_pod_spec.rs`)
// ---------------------------------------------------------------------------

/// Volumes / mounts / probes / tolerations / nodeSelector / affinity summary of
/// one pod (read-only, capped `GET pod`).
///
/// [`validate_describe_args`] (same args as `resource_describe_pod`) → clone
/// the connection `Arc` (`NotFound` when not connected — never auto-connect)
/// and release the lock → `k8x_kube::pod_spec::describe_pod_spec(conn, ns,
/// pod, POD_SPEC_TIMEOUT)` → `IpcError::from`. Request/response only: no
/// task/event/state; no `tracing` of names or payloads.
///
/// # Errors
/// [`IpcError::Invalid`] / [`IpcError::NotFound`]; [`IpcError::K8s`] on API,
/// transport, timeout, size or decode failures (static, never a body).
#[tauri::command]
#[specta::specta]
pub async fn resource_describe_pod_spec(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<k8x_kube::pod_spec::PodSpecDescribe, IpcError> {
    // CS-08b-2: validate → clone the connection Arc and release the lock
    // BEFORE the network call (a hung API server must not block other
    // commands). Not connected → NotFound; never auto-connect. Request/response
    // only: no task/event/state to clean up.
    validate_describe_args(&cluster_id, &namespace, &pod)?;
    // CS-23 F1: binding is the authority; the client id is only a claim.
    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let conn = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(&cluster_id),
        })?;
    k8x_kube::pod_spec::describe_pod_spec(&conn, &namespace, &pod, k8x_kube::pod_spec::POD_SPEC_TIMEOUT)
        .await
        .map_err(IpcError::from)
}
