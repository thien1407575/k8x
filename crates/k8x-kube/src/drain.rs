//! Node drain (CS-22-3, Zone B).
//!
//! Frozen contract: `openspec/changes/cs-22-workload-ops/design.md` §3.4,
//! pinned by `crates/k8x-kube/tests/drain.rs`. STUB (red): constants, types
//! and signatures are final; bodies are implemented by slice 22-3.
//!
//! Rules (implementer): the client is the window's [`ClusterConnection`];
//! the pod set is frozen at `prepare` (ns/name/uid) and `execute` evicts only
//! those pods (Eviction `policy/v1`, `deleteOptions.preconditions.uid`); no
//! `DELETE`, no uncordon, no re-list at execute; writes go through the capped
//! senders of `mutation.rs` (made `pub(crate)`); errors static, bodies never
//! logged. Ticket binding mirrors `mutation::MutationSession` (window +
//! cluster + connection `Weak`/`ptr_eq` + epochs, TTL, caps).

use std::sync::Arc;
use std::time::Duration;

use k8x_core::K8xError;
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::manifest::ManifestOwner;

pub const DRAIN_ID_PREFIX: &str = "d-";
pub const MAX_DRAIN_ID_LEN: usize = 64;
pub const DRAIN_TICKET_TTL: Duration = Duration::from_secs(300);
pub const DRAINS_PER_WINDOW_CAP: usize = 2;
pub const DRAINS_CAP: usize = 8;
/// More pods on the node than this ⇒ prepare refuses (`too many pods`).
pub const MAX_DRAIN_PODS: usize = 200;
pub const MAX_DRAIN_LIST_BYTES: usize = 16 * 1024 * 1024;
pub const DRAIN_PREPARE_TIMEOUT: Duration = Duration::from_secs(30);
pub const DRAIN_REQUEST_TIMEOUT: Duration = Duration::from_secs(15);
pub const DRAIN_DEFAULT_TIMEOUT_SECS: u32 = 300;
pub const DRAIN_MAX_TIMEOUT_SECS: u32 = 1800;
pub const DRAIN_RETRY_INITIAL: Duration = Duration::from_secs(1);
pub const DRAIN_RETRY_MAX: Duration = Duration::from_secs(16);
pub const MIRROR_POD_ANNOTATION: &str = "kubernetes.io/config.mirror";

/// Explicit risk options; both default `false`. `ignoreDaemonSets` is not an
/// option: DaemonSet pods are always skipped.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrainOptions {
    /// Allow evicting pods with `emptyDir` volumes (their data is lost).
    #[serde(default)]
    pub delete_emptydir_data: bool,
    /// Allow evicting pods without a controller (never recreated).
    #[serde(default)]
    pub force: bool,
    /// Overall execute budget; `None` means [`DRAIN_DEFAULT_TIMEOUT_SECS`];
    /// `1..=`[`DRAIN_MAX_TIMEOUT_SECS`].
    #[serde(default)]
    pub timeout_secs: Option<u32>,
}

/// Ticket + timing limits (`Default` = the constants). Tests shrink timings.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct DrainLimits {
    pub drains_per_window: usize,
    pub drains_total: usize,
    pub ticket_ttl: Duration,
    pub retry_initial: Duration,
    pub retry_max: Duration,
    /// Upper bound applied to the options' overall timeout.
    pub timeout_cap: Duration,
}

impl Default for DrainLimits {
    fn default() -> Self {
        Self {
            drains_per_window: DRAINS_PER_WINDOW_CAP,
            drains_total: DRAINS_CAP,
            ticket_ttl: DRAIN_TICKET_TTL,
            retry_initial: DRAIN_RETRY_INITIAL,
            retry_max: DRAIN_RETRY_MAX,
            timeout_cap: Duration::from_secs(u64::from(DRAIN_MAX_TIMEOUT_SECS)),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrainPrepareRequest {
    pub cluster_id: String,
    /// Node name (validated like an object name).
    pub node: String,
    #[serde(default)]
    pub options: DrainOptions,
}

impl DrainPrepareRequest {
    /// `clusterId` → `node` (object-name rules) → `options.timeoutSecs`
    /// (`1..=1800`, names `timeoutSecs`). Zero requests on refusal.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] naming the first invalid field.
    pub fn validate(&self) -> Result<(), K8xError> {
        Err(K8xError::IpcValidation("not implemented (cs-22 stub)".to_owned()))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrainExecuteRequest {
    pub cluster_id: String,
    pub drain_id: String,
}

/// Narrow facts of one pod (input of [`classify_pod`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PodFacts {
    pub namespace: String,
    pub name: String,
    pub uid: String,
    /// `status.phase`.
    pub phase: Option<String>,
    /// `metadata.deletionTimestamp` is set.
    pub terminating: bool,
    /// Has the [`MIRROR_POD_ANNOTATION`] annotation.
    pub mirror: bool,
    /// Kind of the `ownerReferences[controller=true]` entry.
    pub controller_kind: Option<String>,
    /// Any volume is an `emptyDir`.
    pub has_emptydir: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PodDisposition {
    Evict,
    SkipDaemonSet,
    SkipMirror,
    SkipTerminating,
    BlockedUnmanaged,
    BlockedEmptyDir,
}

/// Pure classification, priority order (design §3.4): terminating ⇒
/// `SkipTerminating`; mirror ⇒ `SkipMirror`; controller `DaemonSet` ⇒
/// `SkipDaemonSet`; phase `Succeeded`/`Failed` ⇒ `Evict`; no controller ⇒
/// `BlockedUnmanaged` unless `force`; `emptyDir` ⇒ `BlockedEmptyDir` unless
/// `delete_emptydir_data`; else `Evict`.
#[must_use]
pub fn classify_pod(_pod: &PodFacts, _options: &DrainOptions) -> PodDisposition {
    PodDisposition::SkipMirror
}

/// Result of the per-pod server dry-run of the eviction (PDB preview).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PdbPreview {
    Allowed,
    /// Dry-run eviction answered 429 (a PodDisruptionBudget blocks it now).
    Blocked,
    Unknown,
    /// Not evictable (skipped / blocked) — no dry-run sent.
    NotChecked,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DrainPodPlan {
    pub namespace: String,
    pub name: String,
    pub disposition: PodDisposition,
    pub pdb: PdbPreview,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DrainPlan {
    /// `Some` only when no pod is blocked (a drain with blockers has no ticket).
    pub drain_id: Option<String>,
    pub node: String,
    pub already_cordoned: bool,
    /// Listing order (the order `execute` evicts in).
    pub pods: Vec<DrainPodPlan>,
    pub evict_count: u32,
    pub skip_count: u32,
    pub blocked_count: u32,
    pub options: DrainOptions,
    pub expires_in_secs: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum PodOutcome {
    /// Eviction accepted (201).
    Evicted,
    /// 404: already gone (counts as success).
    Gone,
    /// 409: the pod is no longer the reviewed one (uid precondition) — skipped.
    Changed,
    /// 429 until the deadline: a PodDisruptionBudget kept blocking it.
    Blocked,
    /// Any other error (static token).
    Failed,
    /// The drain stopped before this pod.
    NotAttempted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodResult {
    pub namespace: String,
    pub name: String,
    pub outcome: PodOutcome,
    pub attempts: u32,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum DrainState {
    /// Every planned pod is `Evicted` or `Gone`.
    Completed,
    /// Some pod `Changed` / `Blocked` / `Failed`, run finished normally.
    Incomplete,
    Cancelled,
    TimedOut,
    /// Cordon failed or an eviction answered 403 — nothing more is sent.
    Aborted,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DrainSummary {
    pub state: DrainState,
    pub cordoned: bool,
    pub results: Vec<PodResult>,
}

/// Progress pushed to the UI Channel. Wire: internally tagged `kind`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DrainEvent {
    Started {
        total: u32,
    },
    Cordoned,
    PodRetrying {
        namespace: String,
        name: String,
        attempt: u32,
    },
    PodDone {
        result: PodResult,
    },
    Finished {
        summary: DrainSummary,
    },
}

/// Single-use drain tickets + running-drain registry (cancel flags).
pub struct DrainSession {
    _limits: DrainLimits,
}

impl std::fmt::Debug for DrainSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("DrainSession").finish()
    }
}

impl Default for DrainSession {
    fn default() -> Self {
        Self::new()
    }
}

impl DrainSession {
    #[must_use]
    pub fn new() -> Self {
        Self::with_limits(DrainLimits::default())
    }

    #[must_use]
    pub fn with_limits(limits: DrainLimits) -> Self {
        Self { _limits: limits }
    }

    /// Validate → GET node (uid, `unschedulable`) → LIST pods on the node
    /// (capped, all namespaces) → classify → dry-run cordon (1 request) +
    /// dry-run eviction of every evictable pod → ticket (only when
    /// `blocked_count == 0`).
    ///
    /// # Errors
    /// Validation (zero requests); `too many pods`; mapped API errors;
    /// `response too large`; `timeout`.
    pub async fn prepare(
        &self,
        _conn: &Arc<ClusterConnection>,
        _owner: ManifestOwner,
        _request: &DrainPrepareRequest,
        _timeout: Duration,
    ) -> Result<DrainPlan, K8xError> {
        Err(K8xError::IpcValidation("not implemented (cs-22 stub)".to_owned()))
    }

    /// Take the ticket (binding as `MutationSession::execute`), register the
    /// run, cordon, evict the frozen pods sequentially, report each step via
    /// `on_event`. The node stays cordoned whatever happens.
    ///
    /// # Errors
    /// Ticket refusal (static `IpcValidation` containing "confirm" — the same
    /// text for unknown / foreign / expired); a drain of this node already
    /// running. Request failures are reported in the summary, not as `Err`.
    pub async fn execute(
        &self,
        _conn: &Arc<ClusterConnection>,
        _window_label: &str,
        _request: &DrainExecuteRequest,
        _on_event: &mut (dyn FnMut(DrainEvent) + Send),
    ) -> Result<DrainSummary, K8xError> {
        Err(K8xError::IpcValidation("not implemented (cs-22 stub)".to_owned()))
    }

    /// Ask a running drain of this window to stop (no further evictions).
    pub fn cancel(&self, _window_label: &str, _drain_id: &str) -> bool {
        false
    }

    pub fn revoke(&self, _drain_id: &str) -> bool {
        false
    }

    /// Drop the window's tickets, cancel its running drains, bump its epoch.
    pub fn close_window(&self, _window_label: &str) -> usize {
        0
    }

    /// Same for a cluster.
    pub fn close_cluster(&self, _cluster_id: &str) -> usize {
        0
    }

    #[must_use]
    pub fn len(&self) -> usize {
        0
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
