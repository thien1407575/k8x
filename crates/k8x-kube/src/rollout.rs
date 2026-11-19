//! Rollout status / history (CS-22-1, Zone B) — read-only.
//!
//! Frozen contract: `openspec/changes/cs-22-workload-ops/design.md` §3.1,
//! pinned by `crates/k8x-kube/tests/rollout.rs`.
//!
//! Rules: every GET goes through `discovery::fetch_capped` (never
//! `Client::request`); cluster text is narrow-decoded, sanitized and capped;
//! status messages are static templates with numbers only; zero writes.
//! History lists owned ReplicaSets (Deployment) / ControllerRevisions
//! (StatefulSet, DaemonSet) — `ownerReferences[].uid` must equal the workload
//! uid, never just a label selector.

use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use kube::core::params::ListParams;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout, response_too_large};
use crate::error::map_kube_error;
use crate::manifest::ResourceRef;
use crate::sanitize::sanitize_capped;

pub const ROLLOUT_TIMEOUT: Duration = Duration::from_secs(15);
pub const MAX_ROLLOUT_GET_BYTES: usize = 4 * 1024 * 1024;
pub const MAX_HISTORY_LIST_BYTES: usize = 8 * 1024 * 1024;
/// `limit=` of the ReplicaSet / ControllerRevision LIST.
pub const HISTORY_LIST_LIMIT: u32 = 500;
/// Newest revisions returned.
pub const MAX_HISTORY_REVISIONS: usize = 50;
pub const MAX_CHANGE_CAUSE_CHARS: usize = 256;
pub const MAX_REVISION_IMAGES: usize = 16;
pub const MAX_IMAGE_CHARS: usize = 512;
/// `(group, version, resource)` accepted by status / history / undo.
pub const ROLLOUT_KINDS: [(&str, &str, &str); 3] = [
    ("apps", "v1", "deployments"),
    ("apps", "v1", "statefulsets"),
    ("apps", "v1", "daemonsets"),
];

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RolloutKind {
    Deployment,
    StatefulSet,
    DaemonSet,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum RolloutPhase {
    Complete,
    InProgress,
    /// Deployment `ProgressDeadlineExceeded`.
    Stalled,
    Paused,
    /// `OnDelete` update strategy: nothing to track.
    NotTracked,
}

/// Narrow, already-decoded workload status (input of [`classify_rollout`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RolloutObservation {
    pub kind: RolloutKind,
    pub generation: i64,
    pub observed_generation: i64,
    /// Deployment `spec.paused`.
    pub paused: bool,
    /// Deployment condition `Progressing` has reason `ProgressDeadlineExceeded`.
    pub deadline_exceeded: bool,
    /// StatefulSet / DaemonSet `updateStrategy.type == OnDelete`.
    pub on_delete: bool,
    /// Deployment / StatefulSet `spec.replicas`; DaemonSet `status.desiredNumberScheduled`.
    pub desired: i32,
    /// `status.replicas` (Deployment / StatefulSet; DaemonSet: same as `desired`).
    pub total: i32,
    /// Deployment / StatefulSet `status.updatedReplicas`; DaemonSet `updatedNumberScheduled`.
    pub updated: i32,
    pub ready: i32,
    /// Deployment `availableReplicas`; DaemonSet `numberAvailable`; StatefulSet = `ready`.
    pub available: i32,
    /// StatefulSet `rollingUpdate.partition` (0 when absent).
    pub partition: i32,
    /// StatefulSet `status.updateRevision == status.currentRevision`.
    pub revisions_converged: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RolloutStatus {
    pub phase: RolloutPhase,
    /// Static template + numbers only (never cluster text).
    pub message: String,
    /// CS-05: specta forbids BigInt-family types (i64); the override keeps the
    /// JSON wire value identical while making `just gen-types` succeed.
    #[specta(type = i32)]
    pub generation: i64,
    /// Same CS-05 override as [`Self::generation`].
    #[specta(type = i32)]
    pub observed_generation: i64,
    pub desired: i32,
    pub updated: i32,
    pub ready: i32,
    pub available: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RolloutRevision {
    /// CS-05: specta forbids BigInt-family types (u64); the override only
    /// changes the TS type to `number` — the JSON value is the full integer
    /// (revisions are far below 2^53). Rust logic keeps `u64`.
    #[specta(type = u32)]
    pub revision: u64,
    /// RFC 3339 `creationTimestamp` of the ReplicaSet / ControllerRevision.
    pub created: Option<String>,
    /// Container images of the revision's pod template (at most
    /// [`MAX_REVISION_IMAGES`], each sanitized to [`MAX_IMAGE_CHARS`] chars).
    pub images: Vec<String>,
    /// `kubernetes.io/change-cause`, sanitized to [`MAX_CHANGE_CAUSE_CHARS`] chars.
    pub change_cause: Option<String>,
    pub current: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RolloutHistory {
    /// Newest first, at most [`MAX_HISTORY_REVISIONS`].
    pub revisions: Vec<RolloutRevision>,
    /// More revisions exist than were returned (cap or LIST `continue`).
    pub truncated: bool,
}

/// Longest `creationTimestamp` kept (RFC 3339 is ≤ 35 chars; sanitized).
const MAX_CREATED_CHARS: usize = 64;

/// Is rollout status / history / undo offered for `target`? Namespaced and
/// listed in [`ROLLOUT_KINDS`].
#[must_use]
pub fn supports_rollout(target: &ResourceRef) -> bool {
    target.namespace.is_some() && rollout_kind(target).is_some()
}

/// Pure `kubectl rollout status` semantics (design §3.1 table; first match
/// wins, messages are static templates + numbers only).
#[must_use]
pub fn classify_rollout(obs: &RolloutObservation) -> RolloutStatus {
    let (phase, message) = match obs.kind {
        RolloutKind::Deployment => {
            if obs.paused {
                (RolloutPhase::Paused, "Deployment is paused".to_owned())
            } else if obs.deadline_exceeded {
                (RolloutPhase::Stalled, "progress deadline exceeded".to_owned())
            } else if obs.generation > obs.observed_generation {
                (
                    RolloutPhase::InProgress,
                    "waiting for the controller to observe the new spec".to_owned(),
                )
            } else if obs.updated < obs.desired {
                (
                    RolloutPhase::InProgress,
                    format!("{} of {} replicas updated", obs.updated, obs.desired),
                )
            } else if obs.total > obs.updated {
                (
                    RolloutPhase::InProgress,
                    format!("{} old replicas pending termination", obs.total - obs.updated),
                )
            } else if obs.available < obs.updated {
                (
                    RolloutPhase::InProgress,
                    format!(
                        "{} of {} updated replicas are available",
                        obs.available, obs.updated
                    ),
                )
            } else {
                (RolloutPhase::Complete, "successfully rolled out".to_owned())
            }
        }
        RolloutKind::StatefulSet => {
            if obs.on_delete {
                (RolloutPhase::NotTracked, "update strategy is OnDelete".to_owned())
            } else if obs.generation > obs.observed_generation {
                (
                    RolloutPhase::InProgress,
                    "waiting for the controller to observe the new spec".to_owned(),
                )
            } else if obs.ready < obs.desired {
                (
                    RolloutPhase::InProgress,
                    format!("{} of {} replicas ready", obs.ready, obs.desired),
                )
            } else if obs.partition > 0 {
                let expected = obs.desired - obs.partition;
                if obs.updated < expected {
                    (
                        RolloutPhase::InProgress,
                        format!(
                            "partitioned roll out: {} of {} new pods updated",
                            obs.updated, expected
                        ),
                    )
                } else {
                    (RolloutPhase::Complete, "partitioned roll out complete".to_owned())
                }
            } else if !obs.revisions_converged {
                (
                    RolloutPhase::InProgress,
                    "waiting for the update revision to become current".to_owned(),
                )
            } else {
                (RolloutPhase::Complete, "successfully rolled out".to_owned())
            }
        }
        RolloutKind::DaemonSet => {
            if obs.on_delete {
                (RolloutPhase::NotTracked, "update strategy is OnDelete".to_owned())
            } else if obs.generation > obs.observed_generation {
                (
                    RolloutPhase::InProgress,
                    "waiting for the controller to observe the new spec".to_owned(),
                )
            } else if obs.updated < obs.desired {
                (
                    RolloutPhase::InProgress,
                    format!("{} of {} pods updated", obs.updated, obs.desired),
                )
            } else if obs.available < obs.desired {
                (
                    RolloutPhase::InProgress,
                    format!("{} of {} updated pods are available", obs.available, obs.desired),
                )
            } else {
                (RolloutPhase::Complete, "successfully rolled out".to_owned())
            }
        }
    };
    RolloutStatus {
        phase,
        message,
        generation: obs.generation,
        observed_generation: obs.observed_generation,
        desired: obs.desired,
        updated: obs.updated,
        ready: obs.ready,
        available: obs.available,
    }
}

/// ONE capped GET + [`classify_rollout`].
///
/// # Errors
/// `IpcValidation` (invalid / unsupported target, zero requests); mapped API
/// errors; `response too large`; `timeout`.
pub async fn rollout_status(
    conn: &ClusterConnection,
    target: &ResourceRef,
    timeout: Duration,
) -> Result<RolloutStatus, K8xError> {
    let kind = validate_target(target)?;
    let run = async {
        let doc = get_workload(conn, target).await?;
        Ok(classify_rollout(&observe(&doc, kind)))
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

/// Revisions of a workload (design §3.1): Deployment ⇒ owned ReplicaSets
/// (`ownerReferences[].uid` equals the Deployment uid); StatefulSet /
/// DaemonSet ⇒ owned ControllerRevisions.
///
/// # Errors
/// As [`rollout_status`].
pub async fn rollout_history(
    conn: &ClusterConnection,
    target: &ResourceRef,
    timeout: Duration,
) -> Result<RolloutHistory, K8xError> {
    let kind = validate_target(target)?;
    let run = async {
        let doc = get_workload(conn, target).await?;
        let uid = doc.metadata.uid.clone();
        // `current` marker source: the Deployment's own revision annotation,
        // the StatefulSet's `status.updateRevision` name, or (DaemonSet) the
        // highest owned revision number.
        let current_annotation = doc
            .metadata
            .annotations
            .deployment_revision
            .as_deref()
            .and_then(|s| s.parse::<u64>().ok());
        let update_revision_name = doc.status.update_revision.clone();
        let list = fetch_history_list(conn.client(), target, kind).await?;
        let mut revisions: Vec<RolloutRevision> = Vec::new();
        for item in &list.items {
            // Owned by THIS workload only (uid, never just the selector).
            if !item.metadata.owner_references.iter().any(|o| o.uid == uid) {
                continue;
            }
            let revision = match kind {
                RolloutKind::Deployment => item
                    .metadata
                    .annotations
                    .deployment_revision
                    .as_deref()
                    .and_then(|s| s.parse::<u64>().ok()),
                RolloutKind::StatefulSet | RolloutKind::DaemonSet => item.revision,
            };
            let Some(revision) = revision else { continue };
            let template = match kind {
                RolloutKind::Deployment => item.spec.get("template"),
                RolloutKind::StatefulSet | RolloutKind::DaemonSet => item
                    .data
                    .as_ref()
                    .and_then(|d| d.get("spec"))
                    .and_then(|s| s.get("template")),
            };
            let current = match kind {
                RolloutKind::Deployment => current_annotation == Some(revision),
                RolloutKind::StatefulSet => update_revision_name
                    .as_deref()
                    .is_some_and(|n| n == item.metadata.name),
                RolloutKind::DaemonSet => false, // highest revision, set below
            };
            revisions.push(RolloutRevision {
                revision,
                created: item
                    .metadata
                    .creation_timestamp
                    .as_deref()
                    .map(|s| sanitize_capped(s, MAX_CREATED_CHARS)),
                images: template.map(template_images).unwrap_or_default(),
                change_cause: item
                    .metadata
                    .annotations
                    .change_cause
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .map(|s| sanitize_capped(s, MAX_CHANGE_CAUSE_CHARS)),
                current,
            });
        }
        // Newest first (stable: listing order breaks revision ties).
        revisions.sort_by_key(|r| std::cmp::Reverse(r.revision));
        if kind == RolloutKind::DaemonSet
            && let Some(top) = revisions.first()
        {
            let highest = top.revision;
            for rev in &mut revisions {
                rev.current = rev.revision == highest;
            }
        }
        let truncated = revisions.len() > MAX_HISTORY_REVISIONS || list.metadata.continue_token.is_some();
        revisions.truncate(MAX_HISTORY_REVISIONS);
        Ok(RolloutHistory { revisions, truncated })
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

// ---------------------------------------------------------------------------
// Private helpers (narrow decode; no cluster text beyond sanitized fields)
// ---------------------------------------------------------------------------

/// `ResourceRef::validate` field first, then `namespace` (cluster-scoped
/// refusal), then `resource` (unsupported kind). Zero requests on refusal.
fn validate_target(target: &ResourceRef) -> Result<RolloutKind, K8xError> {
    target.validate()?;
    if target.namespace.is_none() {
        return Err(K8xError::IpcValidation(
            "`namespace` is required — rollout status/history applies to namespaced workloads only"
                .to_owned(),
        ));
    }
    rollout_kind(target).ok_or_else(|| {
        K8xError::IpcValidation(
            "`resource` must be deployments, statefulsets or daemonsets (apps/v1) for rollout operations"
                .to_owned(),
        )
    })
}

pub(crate) fn rollout_kind(target: &ResourceRef) -> Option<RolloutKind> {
    match (
        target.group.as_str(),
        target.version.as_str(),
        target.resource.as_str(),
    ) {
        ("apps", "v1", "deployments") => Some(RolloutKind::Deployment),
        ("apps", "v1", "statefulsets") => Some(RolloutKind::StatefulSet),
        ("apps", "v1", "daemonsets") => Some(RolloutKind::DaemonSet),
        _ => None,
    }
}

/// ONE capped GET of the workload, narrow-decoded.
async fn get_workload(conn: &ClusterConnection, target: &ResourceRef) -> Result<WireWorkload, K8xError> {
    let body = fetch_capped(
        conn.client(),
        &target.collection_path(),
        CappedGet::Get(&target.name),
        None,
        MAX_ROLLOUT_GET_BYTES,
    )
    .await
    .map_err(|e| {
        map_fetch_error(
            e,
            "get",
            &target.resource,
            target.namespace.as_deref(),
            MAX_ROLLOUT_GET_BYTES,
            "workload",
        )
    })?;
    serde_json::from_slice(&body).map_err(|_| invalid_response())
}

/// `(list resource, collection path)` of the owned-history LIST (design §3.1):
/// Deployment ⇒ ReplicaSets, StatefulSet / DaemonSet ⇒ ControllerRevisions.
/// Shared with `mutation::undo_reviewed` (CS-22-2).
pub(crate) fn history_list_path(target: &ResourceRef, kind: RolloutKind) -> (&'static str, String) {
    let ns = target.namespace.as_deref().unwrap_or_default();
    match kind {
        RolloutKind::Deployment => (
            "replicasets",
            format!(
                "/apis/{}/{}/namespaces/{}/replicasets",
                target.group, target.version, ns
            ),
        ),
        RolloutKind::StatefulSet | RolloutKind::DaemonSet => (
            "controllerrevisions",
            format!(
                "/apis/{}/{}/namespaces/{}/controllerrevisions",
                target.group, target.version, ns
            ),
        ),
    }
}

/// ONE capped LIST of the owned history objects (limit [`HISTORY_LIST_LIMIT`],
/// ≤ [`MAX_HISTORY_LIST_BYTES`]) + narrow decode. No internal timeout — the
/// caller bounds it (rollout_history's outer budget; undo_reviewed's own).
/// Shared with `mutation::undo_reviewed` (CS-22-2).
///
/// # Errors
/// Mapped API errors (`"list"`); `response too large`; `invalid response`.
pub(crate) async fn fetch_history_list(
    client: &kube::Client,
    target: &ResourceRef,
    kind: RolloutKind,
) -> Result<WireHistoryList, K8xError> {
    let (list_resource, path) = history_list_path(target, kind);
    let params = ListParams::default().limit(HISTORY_LIST_LIMIT);
    let body = fetch_capped(
        client,
        &path,
        CappedGet::List(&params),
        None,
        MAX_HISTORY_LIST_BYTES,
    )
    .await
    .map_err(|e| {
        map_fetch_error(
            e,
            "list",
            list_resource,
            target.namespace.as_deref(),
            MAX_HISTORY_LIST_BYTES,
            "revision list",
        )
    })?;
    serde_json::from_slice(&body).map_err(|_| invalid_response())
}

fn map_fetch_error(
    err: FetchError,
    verb: &str,
    resource: &str,
    ns: Option<&str>,
    cap: usize,
    what: &str,
) -> K8xError {
    match err {
        FetchError::Kube(e) => map_kube_error(&e, verb, resource, ns),
        FetchError::TooLarge => response_too_large(what, cap),
        FetchError::Read => invalid_response(),
    }
}

fn invalid_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid response".to_owned(),
        hint: "the API server returned an unreadable response — retry; if it persists, \
               compare with `kubectl get` and check the server version"
            .to_owned(),
    }
}

/// Narrow decode of the workload GET into the pure classifier's input.
fn observe(doc: &WireWorkload, kind: RolloutKind) -> RolloutObservation {
    let generation = doc.metadata.generation.unwrap_or(0);
    let observed_generation = doc.status.observed_generation.unwrap_or(0);
    let on_delete = doc
        .spec
        .update_strategy
        .as_ref()
        .and_then(|s| s.strategy_type.as_deref())
        == Some("OnDelete");
    let mut obs = RolloutObservation {
        kind,
        generation,
        observed_generation,
        paused: false,
        deadline_exceeded: false,
        on_delete,
        desired: 0,
        total: 0,
        updated: 0,
        ready: 0,
        available: 0,
        partition: 0,
        revisions_converged: true,
    };
    match kind {
        RolloutKind::Deployment => {
            obs.paused = doc.spec.paused.unwrap_or(false);
            obs.deadline_exceeded = doc
                .status
                .conditions
                .iter()
                .any(|c| c.condition_type == "Progressing" && c.reason == "ProgressDeadlineExceeded");
            obs.desired = doc.spec.replicas.unwrap_or(1);
            obs.total = doc.status.replicas.unwrap_or(0);
            obs.updated = doc.status.updated_replicas.unwrap_or(0);
            obs.ready = doc.status.ready_replicas.unwrap_or(0);
            obs.available = doc.status.available_replicas.unwrap_or(0);
        }
        RolloutKind::StatefulSet => {
            obs.desired = doc.spec.replicas.unwrap_or(1);
            obs.total = doc.status.replicas.unwrap_or(0);
            obs.updated = doc.status.updated_replicas.unwrap_or(0);
            obs.ready = doc.status.ready_replicas.unwrap_or(0);
            obs.available = obs.ready;
            obs.partition = doc
                .spec
                .update_strategy
                .as_ref()
                .and_then(|s| s.rolling_update.as_ref())
                .and_then(|r| r.partition)
                .unwrap_or(0);
            obs.revisions_converged = doc.status.update_revision == doc.status.current_revision;
        }
        RolloutKind::DaemonSet => {
            obs.desired = doc.status.desired_number_scheduled.unwrap_or(0);
            obs.total = obs.desired;
            obs.updated = doc.status.updated_number_scheduled.unwrap_or(0);
            obs.ready = doc.status.number_ready.unwrap_or(0);
            obs.available = doc.status.number_available.unwrap_or(0);
        }
    }
    obs
}

/// Container images of a pod template (containers + initContainers), each
/// sanitized to [`MAX_IMAGE_CHARS`], at most [`MAX_REVISION_IMAGES`].
fn template_images(template: &Value) -> Vec<String> {
    let mut images = Vec::new();
    let Some(spec) = template.get("spec") else {
        return images;
    };
    for key in ["containers", "initContainers"] {
        let Some(containers) = spec.get(key).and_then(Value::as_array) else {
            continue;
        };
        for container in containers {
            if images.len() >= MAX_REVISION_IMAGES {
                return images;
            }
            if let Some(image) = container.get("image").and_then(Value::as_str) {
                images.push(sanitize_capped(image, MAX_IMAGE_CHARS));
            }
        }
    }
    images
}

// ---------------------------------------------------------------------------
// Narrow wire shapes (unknown keys ignored; a mistyped READ field fails the
// decode as `invalid response` — never echoed)
// ---------------------------------------------------------------------------

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireWorkload {
    metadata: WireWorkloadMeta,
    spec: WireWorkloadSpec,
    status: WireWorkloadStatus,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireWorkloadMeta {
    uid: String,
    generation: Option<i64>,
    annotations: WireAnnotations,
}

/// Only the two rollout annotations are ever read into a String.
#[derive(Default, Deserialize)]
#[serde(default)]
pub(crate) struct WireAnnotations {
    #[serde(rename = "deployment.kubernetes.io/revision")]
    pub(crate) deployment_revision: Option<String>,
    #[serde(rename = "kubernetes.io/change-cause")]
    pub(crate) change_cause: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireWorkloadSpec {
    replicas: Option<i32>,
    paused: Option<bool>,
    update_strategy: Option<WireUpdateStrategy>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireUpdateStrategy {
    #[serde(rename = "type")]
    strategy_type: Option<String>,
    rolling_update: Option<WireRollingUpdate>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireRollingUpdate {
    partition: Option<i32>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireWorkloadStatus {
    observed_generation: Option<i64>,
    replicas: Option<i32>,
    updated_replicas: Option<i32>,
    ready_replicas: Option<i32>,
    available_replicas: Option<i32>,
    conditions: Vec<WireCondition>,
    current_revision: Option<String>,
    update_revision: Option<String>,
    desired_number_scheduled: Option<i32>,
    updated_number_scheduled: Option<i32>,
    number_ready: Option<i32>,
    number_available: Option<i32>,
}

/// Only `type` and `reason` are read — never the condition `message`.
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct WireCondition {
    #[serde(rename = "type")]
    condition_type: String,
    reason: String,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct WireHistoryList {
    pub(crate) metadata: WireListMeta,
    pub(crate) items: Vec<WireHistoryItem>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct WireListMeta {
    #[serde(rename = "continue")]
    pub(crate) continue_token: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct WireHistoryItem {
    pub(crate) metadata: WireItemMeta,
    /// ControllerRevision top-level `revision` (absent on ReplicaSets).
    pub(crate) revision: Option<u64>,
    /// ReplicaSet `spec` (only `template` is read).
    pub(crate) spec: Value,
    /// ControllerRevision `data` (only `spec.template` is read).
    pub(crate) data: Option<Value>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct WireItemMeta {
    pub(crate) name: String,
    pub(crate) creation_timestamp: Option<String>,
    pub(crate) annotations: WireAnnotations,
    pub(crate) owner_references: Vec<WireOwnerRef>,
}

/// Only the owner `uid` is read (never name/selector).
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct WireOwnerRef {
    pub(crate) uid: String,
}
