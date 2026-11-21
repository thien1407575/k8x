//! Typed decode of helm JSON, failure classification (design §1.2, §1.3).

use k8x_kube::sanitize::sanitize_capped;
use serde::{Deserialize, Serialize};

use crate::{MAX_HISTORY, MAX_RELEASES, MAX_STDERR_DRAIN_BYTES};

/// Cap of every decoded string field (chars).
const FIELD_CAP: usize = 253;
/// Cap of a history `description` (chars).
const DESCRIPTION_CAP: usize = 256;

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
    /// Every helm read slot (app-wide or this window's) is taken; retry.
    Busy,
}

/// Fixed lowercase substring probes over the stderr head: `unauthorized` /
/// `forbidden` ⇒ `Forbidden`; `cluster unreachable` / `connection refused` /
/// `no such host` ⇒ `ClusterUnreachable`; `not found` ⇒ `ReleaseNotFound`;
/// otherwise `Failed`. Case-insensitive. Probes never see more than
/// [`crate::MAX_STDERR_DRAIN_BYTES`] bytes. Never echoes stderr.
#[must_use]
pub fn classify_failure(_exit_ok: bool, stderr: &[u8]) -> HelmUnavailableReason {
    let head = stderr
        .get(..stderr.len().min(MAX_STDERR_DRAIN_BYTES))
        .unwrap_or_default();
    let text = String::from_utf8_lossy(head).to_ascii_lowercase();
    let any = |probes: &[&str]| probes.iter().any(|p| text.contains(p));
    if any(&["unauthorized", "forbidden"]) {
        HelmUnavailableReason::Forbidden
    } else if any(&["cluster unreachable", "connection refused", "no such host"]) {
        HelmUnavailableReason::ClusterUnreachable
    } else if any(&["not found"]) {
        HelmUnavailableReason::ReleaseNotFound
    } else {
        HelmUnavailableReason::Failed
    }
}

/// Static, actionable, single-line hint per reason (never empty).
#[must_use]
pub fn hint(reason: HelmUnavailableReason) -> &'static str {
    match reason {
        HelmUnavailableReason::NotInstalled => {
            "Install Helm 3 or 4 and make sure `helm` is on an absolute PATH entry, then restart k8x."
        }
        HelmUnavailableReason::UnsupportedVersion => {
            "Only Helm 3 and Helm 4 are supported; upgrade or replace the helm binary."
        }
        HelmUnavailableReason::ClusterUnreachable => {
            "Helm could not reach the cluster API server; check the network, VPN or proxy and retry."
        }
        HelmUnavailableReason::Forbidden => {
            "Your credentials are not allowed to read Helm release data (Secrets) in this namespace."
        }
        HelmUnavailableReason::ReleaseNotFound => {
            "The release or revision no longer exists; refresh the release list."
        }
        HelmUnavailableReason::Timeout => {
            "Helm did not finish in time; retry, or narrow the view to one namespace."
        }
        HelmUnavailableReason::TooLarge => {
            "Helm returned more data than k8x shows; narrow the view to one namespace."
        }
        HelmUnavailableReason::InvalidOutput => {
            "Helm returned output k8x could not read; check the helm version."
        }
        HelmUnavailableReason::Cancelled => "The Helm request was cancelled.",
        HelmUnavailableReason::Failed => {
            "Helm reported an error; run the same helm command in a terminal for details."
        }
        HelmUnavailableReason::Busy => {
            "Other Helm requests are still running; wait for them to finish and retry."
        }
    }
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

/// Helm's list row (snake_case keys; the revision is a STRING).
#[derive(Deserialize)]
struct ListRow {
    name: String,
    namespace: String,
    revision: String,
    updated: String,
    status: String,
    chart: String,
    app_version: String,
}

/// Helm's history row (the revision is a NUMBER).
#[derive(Deserialize)]
struct HistoryRow {
    revision: u32,
    updated: String,
    status: String,
    chart: String,
    app_version: String,
    description: String,
}

fn field(s: &str) -> String {
    sanitize_capped(s, FIELD_CAP)
}

/// Typed serde decode of `helm list -o json`: an array of
/// `{name, namespace, revision (a STRING "3"), updated, status, chart,
/// app_version}`; unknown keys ignored. At most [`crate::MAX_RELEASES`] rows.
///
/// # Errors
/// `InvalidOutput` (not JSON / wrong shape), `TooLarge` (more rows than the cap).
pub fn parse_list(stdout: &[u8]) -> Result<Vec<ReleaseSummary>, HelmUnavailableReason> {
    let rows: Vec<ListRow> =
        serde_json::from_slice(stdout).map_err(|_| HelmUnavailableReason::InvalidOutput)?;
    if rows.len() > MAX_RELEASES {
        return Err(HelmUnavailableReason::TooLarge);
    }
    rows.into_iter()
        .map(|r| {
            let revision = r
                .revision
                .trim()
                .parse::<u32>()
                .map_err(|_| HelmUnavailableReason::InvalidOutput)?;
            Ok(ReleaseSummary {
                name: field(&r.name),
                namespace: field(&r.namespace),
                revision,
                status: field(&r.status),
                chart: field(&r.chart),
                app_version: field(&r.app_version),
                updated: field(&r.updated),
            })
        })
        .collect()
}

/// Typed serde decode of `helm history -o json`: an array of
/// `{revision (a NUMBER), updated, status, chart, app_version, description}`.
/// At most [`crate::MAX_HISTORY`] rows.
///
/// # Errors
/// `InvalidOutput`, `TooLarge`.
pub fn parse_history(stdout: &[u8]) -> Result<Vec<RevisionRow>, HelmUnavailableReason> {
    let rows: Vec<HistoryRow> =
        serde_json::from_slice(stdout).map_err(|_| HelmUnavailableReason::InvalidOutput)?;
    if rows.len() > MAX_HISTORY {
        return Err(HelmUnavailableReason::TooLarge);
    }
    Ok(rows
        .into_iter()
        .map(|r| RevisionRow {
            revision: r.revision,
            status: field(&r.status),
            chart: field(&r.chart),
            app_version: field(&r.app_version),
            updated: field(&r.updated),
            description: sanitize_capped(&r.description, DESCRIPTION_CAP),
        })
        .collect())
}
