//! Typed decode of helm JSON, failure classification (design §1.2, §1.3).
//! **Frozen stub (red).**

use serde::Serialize;

/// Why a Helm read is unavailable (wire: camelCase). A helm failure is data.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HelmUnavailableReason {
    NotInstalled,
    UnsupportedVersion,
    ClusterUnreachable,
    Forbidden,
    ReleaseNotFound,
    Timeout,
    TooLarge,
    InvalidOutput,
    Cancelled,
    Failed,
}

/// Fixed lowercase substring probes over the stderr head: `unauthorized` /
/// `forbidden` ⇒ `Forbidden`; `cluster unreachable` / `connection refused` /
/// `no such host` ⇒ `ClusterUnreachable`; `not found` ⇒ `ReleaseNotFound`;
/// otherwise `Failed`. Case-insensitive. Probes never see more than
/// [`crate::MAX_STDERR_DRAIN_BYTES`] bytes. Never echoes stderr.
#[must_use]
pub fn classify_failure(_exit_ok: bool, _stderr: &[u8]) -> HelmUnavailableReason {
    // STUB (red).
    HelmUnavailableReason::Failed
}

/// Static, actionable, single-line hint per reason (never empty).
#[must_use]
pub fn hint(_reason: HelmUnavailableReason) -> &'static str {
    // STUB (red).
    ""
}

/// `helm list --output=json` row (wire: camelCase). Every string sanitized
/// (`k8x_kube::sanitize::sanitize_capped`; ≤ 253 chars, `chart` / `status` …).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseSummary {
    pub name: String,
    pub namespace: String,
    pub revision: u32,
    pub status: String,
    pub chart: String,
    pub app_version: String,
    pub updated: String,
}

/// `helm history --output=json` row (wire: camelCase); `description` ≤ 256.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RevisionRow {
    pub revision: u32,
    pub status: String,
    pub chart: String,
    pub app_version: String,
    pub updated: String,
    pub description: String,
}

/// Typed serde decode of `helm list -o json`: an array of
/// `{name, namespace, revision (a STRING "3"), updated, status, chart,
/// app_version}`; unknown keys ignored. At most [`crate::MAX_RELEASES`] rows.
///
/// # Errors
/// `InvalidOutput` (not JSON / wrong shape), `TooLarge` (more rows than the cap).
pub fn parse_list(_stdout: &[u8]) -> Result<Vec<ReleaseSummary>, HelmUnavailableReason> {
    // STUB (red).
    Err(HelmUnavailableReason::Failed)
}

/// Typed serde decode of `helm history -o json`: an array of
/// `{revision (a NUMBER), updated, status, chart, app_version, description}`.
/// At most [`crate::MAX_HISTORY`] rows.
///
/// # Errors
/// `InvalidOutput`, `TooLarge`.
pub fn parse_history(_stdout: &[u8]) -> Result<Vec<RevisionRow>, HelmUnavailableReason> {
    // STUB (red).
    Err(HelmUnavailableReason::Failed)
}
