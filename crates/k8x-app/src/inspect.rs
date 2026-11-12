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

use k8x_kube::describe::PodDescribe;

use crate::ipc_error::IpcError;
use crate::state::AppState;

/// Boundary validation for `resource_describe_pod` (module contract).
///
/// # Errors
/// [`IpcError::Invalid`] naming the offending field.
pub fn validate_describe_args(cluster_id: &str, namespace: &str, pod: &str) -> Result<(), IpcError> {
    // STUB (CS-08a [red]) — implementer: see module contract.
    let _ = (cluster_id, namespace, pod);
    Err(IpcError::Invalid {
        message: "not implemented (CS-08a stub)".to_owned(),
    })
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
    // STUB (CS-08a [red]) — implementer: see module contract.
    let _ = state;
    validate_describe_args(&cluster_id, &namespace, &pod)?;
    Err(IpcError::Invalid {
        message: "not implemented (CS-08a stub)".to_owned(),
    })
}
