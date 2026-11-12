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

use k8x_kube::describe::{DESCRIBE_TIMEOUT, PodDescribe};

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Max chars of the caller's own input echoed back in an error (W6 no-echo).
const MAX_ECHO_CHARS: usize = 64;
/// `clusterId` is an opaque context/ARN string — only length/emptiness checked.
const MAX_CLUSTER_ID_CHARS: usize = 253;

/// Boundary validation for `resource_describe_pod` (module contract).
///
/// Checked in order `clusterId` → `namespace` → `pod`; the message names the
/// offending field and echoes at most [`MAX_ECHO_CHARS`] chars of the input,
/// escaped (`char::escape_default`) — never raw control/bidi chars.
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
                preview(namespace)
            ),
        });
    }
    if !is_dns1123_subdomain(pod) {
        return Err(IpcError::Invalid {
            message: format!(
                "pod \"{}\" is invalid: must be a DNS-1123 subdomain (lowercase letters/digits, '-' or '.', labels start/end alphanumeric, max 253 chars)",
                preview(pod)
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
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: String,
    pod: String,
) -> Result<PodDescribe, IpcError> {
    validate_describe_args(&cluster_id, &namespace, &pod)?;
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
            message: format!("cluster `{}` is not connected", preview(&cluster_id)),
        })?;
    k8x_kube::describe::describe_pod(&conn, &namespace, &pod, DESCRIBE_TIMEOUT)
        .await
        .map_err(IpcError::from)
}

/// Escaped, length-capped preview of the caller's own input (never cluster data).
fn preview(s: &str) -> String {
    s.chars()
        .take(MAX_ECHO_CHARS)
        .flat_map(char::escape_default)
        .collect()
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
