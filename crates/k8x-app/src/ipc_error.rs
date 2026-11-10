//! IPC error contract (CS-05, Zone B).
//!
//! One tagged enum crosses the IPC boundary so the UI can render actionable
//! errors (PRINCIPLES D7) without string parsing. Serialized `camelCase` with
//! a `kind` tag; exported to TS via tauri-specta (single source of truth).
//!
//! STUB (red commit): the `K8xError` taxonomy mapping lands in the green
//! commit — see `openspec/changes/cs-05-ipc-ui-pods/design.md`.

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
}

impl From<k8x_core::K8xError> for IpcError {
    fn from(err: k8x_core::K8xError) -> Self {
        // STUB (red): real 1-1 taxonomy mapping lands in the green commit.
        IpcError::Invalid {
            message: format!("stub mapping: {err}"),
        }
    }
}
