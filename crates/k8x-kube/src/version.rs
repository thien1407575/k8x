//! API server version probe for the connection banner (CS-18a, Zone B).
//!
//! `GET /version` through the existing [`ClusterConnection`] client — no
//! custom auth, no kubeconfig access (DECISIONS #29). The response is
//! **untrusted cluster data**: only a sanitized, length-capped version string
//! leaves this module ([`ServerVersion`]); build metadata (compiler, commit,
//! build date, platform) is dropped.
//!
//! Contract (openspec/changes/cs-18a-shell-foundation/design.md — frozen):
//! - [`sanitize_version`]: keep ASCII graphic chars only (drops control,
//!   escape, bidi and every other non-ASCII char), cap at
//!   [`MAX_VERSION_LEN`] chars; empty `gitVersion` → fallback
//!   `v<major>.<minor>` built from the same filter (each part ≤ 8 chars);
//!   still nothing usable → `None`.
//! - [`server_version`]: bounded by `timeout`; elapsed → `K8xError::K8s`
//!   `{ code: Unknown, reason: "timeout", hint }`; API/transport errors go
//!   through `error::map_kube_error(err, "get", "/version", None)` (never a
//!   response body); unusable payload → `K8xError::K8s { code: Unknown,
//!   reason: "invalid version response", hint }`.

use std::time::Duration;

use k8s_openapi::apimachinery::pkg::version::Info;
use k8x_core::{K8sErrorCode, K8xError};
use serde::Serialize;

use crate::client::ClusterConnection;

/// Default bound for the banner probe (DEV-WORKFLOW §4.2: every network call
/// has a timeout; kube 5 has no default read timeout).
pub const VERSION_TIMEOUT: Duration = Duration::from_secs(10);

/// Max chars of the sanitized version string shown on the banner.
pub const MAX_VERSION_LEN: usize = 64;

/// Sanitized API server version — the ONLY shape that leaves this module.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ServerVersion {
    /// e.g. `v1.33.2` or `v1.30.4-eks-a737599` (ASCII graphic, ≤ 64 chars).
    pub git_version: String,
}

/// Reduce an untrusted `/version` payload to a displayable [`ServerVersion`].
#[must_use]
pub fn sanitize_version(info: &Info) -> Option<ServerVersion> {
    // CS-18a stub — implementer replaces (design.md §Rust).
    let _ = info;
    None
}

/// Fetch `/version` of a connected cluster, bounded by `timeout`.
///
/// # Errors
/// See the module contract: `reason: "timeout"` on elapsed timeout, mapped
/// kube errors otherwise, `reason: "invalid version response"` when nothing
/// displayable remains after sanitizing.
pub async fn server_version(conn: &ClusterConnection, timeout: Duration) -> Result<ServerVersion, K8xError> {
    // CS-18a stub — implementer replaces (design.md §Rust).
    let _ = (conn, timeout);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "CS-18a stub".to_owned(),
    })
}
