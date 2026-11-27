//! IPC error contract (CS-05, Zone B).
//!
//! One tagged enum crosses the IPC boundary so the UI can render actionable
//! errors (PRINCIPLES D7) without string parsing. Serialized `camelCase` with
//! a `kind` tag; exported to TS via tauri-specta (single source of truth —
//! shape pinned by `crates/k8x-core/tests/wire.rs`).

use k8x_core::K8xError;
use serde::Serialize;

#[derive(Debug, Clone, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "kind")]
pub enum IpcError {
    /// Authentication/kubeconfig-access problem (expired token, exec plugin).
    Auth { message: String },
    /// Config file problem (path + message).
    Config { path: String, message: String },
    /// Kubernetes API error (numeric code + reason token + actionable hint).
    K8s { code: u16, reason: String, hint: String },
    /// Referenced cluster is not connected.
    NotFound { message: String },
    /// IPC payload failed validation at the boundary (names the field).
    Invalid { message: String },
    /// The operation was cancelled before it completed (CS-18b: connect
    /// cancelled by the user, superseded, or its window reloaded/closed).
    /// Additive — UI treats it as "back to No cluster", never an error frame.
    Cancelled { message: String },
    /// CS-37: a write was refused by the safe cluster guard (DECISIONS #55).
    /// `context_name` is the kube context (cluster key, not a secret); the UI
    /// builds the copy from `reason` and never shows a server message.
    SafeCluster {
        #[serde(rename = "contextName")]
        context_name: String,
        reason: k8x_config::safe_cluster::SafeClusterReason,
    },
}

impl From<k8x_config::safe_cluster::SafeClusterRefusal> for IpcError {
    fn from(refusal: k8x_config::safe_cluster::SafeClusterRefusal) -> Self {
        IpcError::SafeCluster {
            context_name: refusal.context_name,
            reason: refusal.reason,
        }
    }
}

/// Map the shared taxonomy 1-1 (design.md). `PolicyDenied` cannot occur in
/// CS-05 (read-only commands, no policy engine yet); it is surfaced as
/// `Invalid` so the message reaches the user unchanged.
impl From<K8xError> for IpcError {
    fn from(err: K8xError) -> Self {
        match err {
            K8xError::K8s { code, reason, hint } => IpcError::K8s {
                code: code.as_u16(),
                reason,
                hint,
            },
            K8xError::Auth(message) => IpcError::Auth { message },
            K8xError::Config { path, message } => IpcError::Config { path, message },
            K8xError::PolicyDenied(message) | K8xError::IpcValidation(message) => {
                IpcError::Invalid { message }
            }
        }
    }
}
