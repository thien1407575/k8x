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

/// Keep only `char::is_ascii_graphic()` chars (drops control, ESC, DEL,
/// spaces, bidi marks and every other non-ASCII char), capped at `max` chars.
fn clean(s: &str, max: usize) -> String {
    s.chars().filter(char::is_ascii_graphic).take(max).collect()
}

/// Reduce an untrusted `/version` payload to a displayable [`ServerVersion`].
///
/// Only `git_version`/`major`/`minor` are ever read; every other `Info`
/// field (compiler, commit, buildDate, platform, goVersion…) is dropped and
/// never leaves this module (design.md threat model).
#[must_use]
pub fn sanitize_version(info: &Info) -> Option<ServerVersion> {
    let git_version = clean(&info.git_version, MAX_VERSION_LEN);
    if !git_version.is_empty() {
        return Some(ServerVersion { git_version });
    }
    // Fallback `v<major>.<minor>` (or bare `v<major>`), each part ≤ 8 chars.
    let major = clean(&info.major, 8);
    if major.is_empty() {
        return None;
    }
    let minor = clean(&info.minor, 8);
    let git_version = if minor.is_empty() {
        format!("v{major}")
    } else {
        format!("v{major}.{minor}")
    };
    Some(ServerVersion { git_version })
}

/// Fetch `/version` of a connected cluster, bounded by `timeout`.
///
/// # Errors
/// See the module contract: `reason: "timeout"` on elapsed timeout, mapped
/// kube errors otherwise, `reason: "invalid version response"` when nothing
/// displayable remains after sanitizing.
pub async fn server_version(conn: &ClusterConnection, timeout: Duration) -> Result<ServerVersion, K8xError> {
    let info = tokio::time::timeout(timeout, conn.client().apiserver_version())
        .await
        .map_err(|_elapsed| K8xError::K8s {
            code: K8sErrorCode::Unknown,
            reason: "timeout".to_owned(),
            hint: format!(
                "no response from the API server within {}s — check VPN/proxy, cluster health, \
                 or a pending exec-plugin login",
                timeout.as_secs()
            ),
        })?
        .map_err(|e| match e {
            // A 200 body that is not an `Info` object: serde's message quotes
            // the offending server bytes — never let them cross IPC
            // (security review CS-18a L1). Same static error as "nothing
            // displayable".
            kube::Error::SerdeError(_) => invalid_version_response(),
            other => crate::error::map_kube_error(&other, "get", "/version", None),
        })?;
    sanitize_version(&info).ok_or_else(invalid_version_response)
}

/// Static error for an unusable `/version` payload (never carries server text).
fn invalid_version_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid version response".to_owned(),
        hint: "the API server returned no usable version — retry; if it persists, check the server URL"
            .to_owned(),
    }
}
