//! CS-34-4a — effective environment of one pod, with resolved values.
//!
//! STUB (planner, `[red]`): the DTOs and the signature are frozen by
//! `openspec/changes/cs-34-inspector-ux/design.md` §34-4a; the body is the
//! implementer's. Security contract: a Secret value never enters any DTO
//! (`EnvValue::Masked` carries length + UTF-8 flag only), sensitive literal
//! names and the last-applied annotation are `Redacted`, nothing is logged.

use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use serde::Serialize;

use crate::client::ClusterConnection;
use crate::config_data::ConfigKind;

/// Default timeout for the whole resolution (pod GET + object GETs).
pub const POD_ENV_TIMEOUT: Duration = Duration::from_secs(15);
/// Env rows kept across all containers (rest ⇒ `truncated`).
pub const POD_ENV_ROWS_MAX: usize = 512;
/// Mount rows kept (rest ⇒ `truncated`).
pub const POD_ENV_MOUNTS_MAX: usize = 128;

/// Effective environment of one pod.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodEnvironment {
    pub containers: Vec<ContainerEnv>,
    pub mounts: Vec<ConfigMount>,
    pub truncated: bool,
}

/// One container's effective variables (kubelet precedence, one row per name).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ContainerEnv {
    pub container: String,
    pub kind: EnvContainerKind,
    pub vars: Vec<EnvVarRow>,
    pub env_from_issues: Vec<EnvFromIssue>,
}

/// `init` (initContainers without restartPolicy Always), `sidecar`
/// (initContainers with restartPolicy Always), `main`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum EnvContainerKind {
    Init,
    Sidecar,
    Main,
}

/// One effective variable.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvVarRow {
    pub name: String,
    pub source: EnvVarSource,
    pub value: EnvValue,
}

/// Where a variable comes from.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EnvVarSource {
    Literal,
    ConfigMapKey {
        object: String,
        key: String,
        optional: bool,
    },
    SecretKey {
        object: String,
        key: String,
        optional: bool,
    },
    Field {
        path: String,
    },
    ResourceField {
        resource: String,
        container: String,
    },
    EnvFrom {
        kind: ConfigKind,
        object: String,
        key: String,
        prefix: String,
        optional: bool,
    },
}

/// Resolved value. A Secret-backed row is ALWAYS `Masked`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum EnvValue {
    Value { value: String, truncated: bool },
    Redacted,
    Masked { byte_len: u32, binary: bool },
    Missing,
    Forbidden,
    Unresolved,
}

/// An envFrom source whose object could not be read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct EnvFromIssue {
    pub kind: ConfigKind,
    pub object: String,
    pub prefix: String,
    pub optional: bool,
    pub reason: EnvFromIssueReason,
}

/// Why an envFrom source has no rows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum EnvFromIssueReason {
    Missing,
    Forbidden,
}

/// A ConfigMap/Secret volume mounted into a container.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ConfigMount {
    pub container: String,
    pub mount_path: String,
    pub sub_path: Option<String>,
    pub volume: String,
    pub kind: ConfigKind,
    pub object: String,
    pub read_only: bool,
}

/// Resolve the effective environment of `pod` in `ns`.
///
/// # Errors
/// Validation (zero requests); the pod GET's API errors; response too large;
/// invalid response; timeout. A referenced object's 401/403/404 is a row
/// variant or an [`EnvFromIssue`], never `Err`.
pub async fn get_pod_environment(
    conn: &ClusterConnection,
    ns: &str,
    pod: &str,
    timeout: Duration,
) -> Result<PodEnvironment, K8xError> {
    let _ = (conn, ns, pod, timeout);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "cs-34-4a stub".to_owned(),
    })
}
