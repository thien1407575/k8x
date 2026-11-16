//! Rollout status / history (CS-22-1, Zone B) — read-only.
//!
//! Frozen contract: `openspec/changes/cs-22-workload-ops/design.md` §3.1,
//! pinned by `crates/k8x-kube/tests/rollout.rs`. STUB (red): constants, types
//! and signatures are final; bodies are implemented by slice 22-1.
//!
//! Rules (implementer): every GET goes through `discovery::fetch_capped`
//! (never `Client::request`); cluster text is narrow-decoded, sanitized and
//! capped; messages are static templates with numbers only; zero writes.

use std::time::Duration;

use k8x_core::K8xError;
use serde::Serialize;

use crate::client::ClusterConnection;
use crate::manifest::ResourceRef;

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
    pub generation: i64,
    pub observed_generation: i64,
    pub desired: i32,
    pub updated: i32,
    pub ready: i32,
    pub available: i32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct RolloutRevision {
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

/// Is rollout status / history / undo offered for `target`? Namespaced and
/// listed in [`ROLLOUT_KINDS`].
#[must_use]
pub fn supports_rollout(_target: &ResourceRef) -> bool {
    false
}

/// Pure `kubectl rollout status` semantics (design §3.1 table).
#[must_use]
pub fn classify_rollout(obs: &RolloutObservation) -> RolloutStatus {
    RolloutStatus {
        phase: RolloutPhase::NotTracked,
        message: String::new(),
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
    _conn: &ClusterConnection,
    _target: &ResourceRef,
    _timeout: Duration,
) -> Result<RolloutStatus, K8xError> {
    Err(K8xError::IpcValidation("not implemented (cs-22 stub)".to_owned()))
}

/// Revisions of a workload (design §3.1): Deployment ⇒ owned ReplicaSets
/// (`ownerReferences[].uid` equals the Deployment uid); StatefulSet /
/// DaemonSet ⇒ owned ControllerRevisions.
///
/// # Errors
/// As [`rollout_status`].
pub async fn rollout_history(
    _conn: &ClusterConnection,
    _target: &ResourceRef,
    _timeout: Duration,
) -> Result<RolloutHistory, K8xError> {
    Err(K8xError::IpcValidation("not implemented (cs-22 stub)".to_owned()))
}
