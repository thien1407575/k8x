//! Node drain (CS-22-3, Zone B).
//!
//! Frozen contract: `openspec/changes/cs-22-workload-ops/design.md` §3.4,
//! pinned by `crates/k8x-kube/tests/drain.rs`. Constants, types and signatures
//! are final (planner-owned stub); slice 22-3 implements the bodies.
//!
//! Rules (implementer): the client is the window's [`ClusterConnection`];
//! the pod set is frozen at `prepare` (ns/name/uid) and `execute` evicts only
//! those pods (Eviction `policy/v1`, `deleteOptions.preconditions.uid`); no
//! `DELETE`, no uncordon, no re-list at execute; writes go through the capped
//! senders of `mutation.rs` (made `pub(crate)`); errors static, bodies never
//! logged. Ticket binding mirrors `mutation::MutationSession` (window +
//! cluster + connection `Weak`/`ptr_eq` + epochs, TTL, caps).

use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use kube::core::params::ListParams;
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::client::ClusterConnection;
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout, response_too_large};
use crate::error::map_kube_error;
use crate::manifest::{MAX_OBJECT_NAME_LEN, ManifestOwner, ResourceRef};
use crate::mutation::{MAX_CLUSTER_ID_CHARS, MutationReply, WireKind, send_mutation};
use crate::sanitize::sanitize_capped;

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

/// Cap on the node GET read by `prepare` (narrow decode: uid + unschedulable).
const MAX_DRAIN_NODE_GET_BYTES: usize = 4 * 1024 * 1024;
/// Cancel/deadline poll granularity during 429 backoff sleeps (design D9).
const CANCEL_POLL: Duration = Duration::from_millis(50);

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
        if self.cluster_id.trim().is_empty() {
            return Err(K8xError::IpcValidation(
                "`clusterId` must not be empty — connect a cluster and retry".to_owned(),
            ));
        }
        if self.cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
            return Err(K8xError::IpcValidation(format!(
                "`clusterId` is too long (max {MAX_CLUSTER_ID_CHARS} chars) — use a valid context name"
            )));
        }
        validate_node_name(&self.node)?;
        if let Some(secs) = self.options.timeout_secs
            && !(1..=DRAIN_MAX_TIMEOUT_SECS).contains(&secs)
        {
            return Err(K8xError::IpcValidation(format!(
                "`timeoutSecs` must be between 1 and {DRAIN_MAX_TIMEOUT_SECS} seconds"
            )));
        }
        Ok(())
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
pub fn classify_pod(pod: &PodFacts, options: &DrainOptions) -> PodDisposition {
    if pod.terminating {
        return PodDisposition::SkipTerminating;
    }
    if pod.mirror {
        return PodDisposition::SkipMirror;
    }
    if pod.controller_kind.as_deref() == Some("DaemonSet") {
        return PodDisposition::SkipDaemonSet;
    }
    if matches!(pod.phase.as_deref(), Some("Succeeded" | "Failed")) {
        return PodDisposition::Evict;
    }
    if pod.controller_kind.is_none() && !options.force {
        return PodDisposition::BlockedUnmanaged;
    }
    if pod.has_emptydir && !options.delete_emptydir_data {
        return PodDisposition::BlockedEmptyDir;
    }
    PodDisposition::Evict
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
    limits: DrainLimits,
    store: Mutex<DrainStore>,
}

impl std::fmt::Debug for DrainSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Manual on purpose: tickets hold pod identities and request facts —
        // counts only (design §3.4 Debug/logs).
        let store = lock(&self.store);
        f.debug_struct("DrainSession")
            .field("limits", &self.limits)
            .field("tickets", &store.tickets.len())
            .field("running", &store.running.len())
            .finish()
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
        Self {
            limits,
            store: Mutex::new(DrainStore::default()),
        }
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
        conn: &Arc<ClusterConnection>,
        owner: ManifestOwner,
        request: &DrainPrepareRequest,
        timeout: Duration,
    ) -> Result<DrainPlan, K8xError> {
        // Everything below is pure until the node GET: refusals send nothing.
        request.validate()?;
        if owner.cluster_id != request.cluster_id {
            return Err(K8xError::IpcValidation(
                "`clusterId` does not match this window's cluster — reopen the dialog and retry".to_owned(),
            ));
        }
        // Captured before any await: a window reload / cluster close during
        // the preview makes `issue_ticket` refuse (CS-12 binding semantics).
        let epochs = self.epochs(&owner);
        let node_ref = ResourceRef {
            group: String::new(),
            version: "v1".to_owned(),
            resource: "nodes".to_owned(),
            namespace: None,
            name: request.node.clone(),
        };

        let run = async {
            // ONE capped GET of the node (uid + unschedulable only).
            let bytes = fetch_capped(
                conn.client(),
                &node_ref.collection_path(),
                CappedGet::Get(&node_ref.name),
                None,
                MAX_DRAIN_NODE_GET_BYTES,
            )
            .await
            .map_err(|e| map_fetch(e, "get", "nodes", MAX_DRAIN_NODE_GET_BYTES, "node"))?;
            let node: WireNode = serde_json::from_slice(&bytes).map_err(|_| invalid_response())?;
            if node.metadata.uid.trim().is_empty() || node.metadata.uid.chars().count() > MAX_OBJECT_NAME_LEN
            {
                return Err(invalid_response());
            }

            // ONE capped, node-scoped, all-namespaces pod LIST (limit 201:
            // one more than the cap so an over-full node is detectable).
            let params = ListParams::default()
                .fields(&format!("spec.nodeName={}", request.node))
                .limit(u32::try_from(MAX_DRAIN_PODS + 1).unwrap_or(u32::MAX));
            let bytes = fetch_capped(
                conn.client(),
                "/api/v1/pods",
                CappedGet::List(&params),
                None,
                MAX_DRAIN_LIST_BYTES,
            )
            .await
            .map_err(|e| map_fetch(e, "list", "pods", MAX_DRAIN_LIST_BYTES, "pod list"))?;
            let list: WirePodList = serde_json::from_slice(&bytes).map_err(|_| invalid_response())?;
            if list.items.len() > MAX_DRAIN_PODS {
                return Err(too_many_pods());
            }

            // Narrow facts → pure classification. Invalid pod identities
            // fail closed (they would become request path segments).
            let mut pods: Vec<(PodFacts, PodDisposition)> = Vec::with_capacity(list.items.len());
            for item in list.items {
                let facts = pod_facts(item)?;
                let disposition = classify_pod(&facts, &request.options);
                pods.push((facts, disposition));
            }

            // ONE dry-run cordon PATCH (same body as the real one). Every
            // prepare write carries the dry-run flag in query AND body.
            let cordon = cordon_body(&node.metadata.uid)?;
            let reply = send_mutation(
                conn.client(),
                &node_ref,
                WireKind::PatchNode,
                &cordon,
                true,
                "patch",
            )
            .await?;
            if reply.is_error {
                return Err(reply_error(&reply, "patch", "nodes", None));
            }
            if reply.failed {
                return Err(invalid_response());
            }
            if reply.over {
                return Err(response_too_large("node", MAX_DRAIN_NODE_GET_BYTES));
            }

            // One dry-run eviction per EVICTABLE pod, sequential, listing
            // order. 2xx ⇒ Allowed, 429 ⇒ Blocked, anything else ⇒ Unknown
            // (a PDB block is retried at execute — it is not a blocker).
            let mut plan_pods: Vec<DrainPodPlan> = Vec::with_capacity(pods.len());
            let mut evictable: Vec<FrozenPod> = Vec::new();
            for (facts, disposition) in &pods {
                let mut pdb = PdbPreview::NotChecked;
                if *disposition == PodDisposition::Evict {
                    let frozen = FrozenPod {
                        namespace: facts.namespace.clone(),
                        name: facts.name.clone(),
                        uid: facts.uid.clone(),
                    };
                    let target = pod_ref(&frozen);
                    let body = eviction_body(&frozen, true)?;
                    let sent = tokio::time::timeout(
                        DRAIN_REQUEST_TIMEOUT,
                        send_mutation(conn.client(), &target, WireKind::Eviction, &body, true, "create"),
                    )
                    .await;
                    pdb = match sent {
                        Ok(Ok(r)) if r.http == 429 => PdbPreview::Blocked,
                        Ok(Ok(r)) if !r.is_error && !r.failed && !r.over => PdbPreview::Allowed,
                        _ => PdbPreview::Unknown,
                    };
                    evictable.push(frozen);
                }
                plan_pods.push(DrainPodPlan {
                    namespace: sanitize_capped(&facts.namespace, MAX_OBJECT_NAME_LEN),
                    name: sanitize_capped(&facts.name, MAX_OBJECT_NAME_LEN),
                    disposition: *disposition,
                    pdb,
                });
            }
            Ok((node.metadata.uid, node.spec.unschedulable, plan_pods, evictable))
        };
        let (node_uid, already_cordoned, plan_pods, evictable) = tokio::time::timeout(timeout, run)
            .await
            .map_err(|_| request_timeout())??;

        let count = |d: PodDisposition| {
            u32::try_from(plan_pods.iter().filter(|p| p.disposition == d).count()).unwrap_or(u32::MAX)
        };
        let evict_count = count(PodDisposition::Evict);
        let skip_count = count(PodDisposition::SkipDaemonSet)
            + count(PodDisposition::SkipMirror)
            + count(PodDisposition::SkipTerminating);
        let blocked_count = count(PodDisposition::BlockedUnmanaged) + count(PodDisposition::BlockedEmptyDir);

        // A ticket only when nothing is blocked (design D7).
        let drain_id = if blocked_count == 0 {
            Some(self.issue_ticket(
                &owner,
                conn,
                epochs,
                DrainTicket {
                    id: String::new(),
                    conn: Arc::downgrade(conn),
                    window_label: owner.window_label.clone(),
                    cluster_id: owner.cluster_id.clone(),
                    node: request.node.clone(),
                    node_uid,
                    options: request.options,
                    pods: evictable,
                    created: Instant::now(),
                },
            )?)
        } else {
            None
        };
        Ok(DrainPlan {
            drain_id,
            node: request.node.clone(),
            already_cordoned,
            pods: plan_pods,
            evict_count,
            skip_count,
            blocked_count,
            options: request.options,
            expires_in_secs: u32::try_from(self.limits.ticket_ttl.as_secs()).unwrap_or(u32::MAX),
        })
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
        conn: &Arc<ClusterConnection>,
        window_label: &str,
        request: &DrainExecuteRequest,
        on_event: &mut (dyn FnMut(DrainEvent) + Send),
    ) -> Result<DrainSummary, K8xError> {
        validate_drain_id(&request.drain_id)?;
        // Take (consume) the ticket under the lock; binding refusals keep it
        // (expired tickets are dropped). Every valid execute consumes it.
        let ticket = {
            let mut store = lock(&self.store);
            let Some(pos) = store.tickets.iter().position(|t| t.id == request.drain_id) else {
                return Err(confirm_refusal());
            };
            let t = &store.tickets[pos];
            if t.created.elapsed() >= self.limits.ticket_ttl {
                store.tickets.remove(pos);
                return Err(confirm_refusal());
            }
            if t.window_label != window_label
                || t.cluster_id != request.cluster_id
                || !Weak::ptr_eq(&t.conn, &Arc::downgrade(conn))
            {
                return Err(confirm_refusal());
            }
            store.tickets.remove(pos)
        };
        // D9: one running drain per cluster+node — checked AFTER the ticket
        // is taken (a refused rival still consumes its single-use ticket).
        let cancel = Arc::new(AtomicBool::new(false));
        {
            let mut store = lock(&self.store);
            if store
                .running
                .iter()
                .any(|r| r.cluster_id == ticket.cluster_id && r.node == ticket.node)
            {
                return Err(already_running());
            }
            store.running.push(RunningDrain {
                id: ticket.id.clone(),
                window_label: window_label.to_owned(),
                cluster_id: ticket.cluster_id.clone(),
                node: ticket.node.clone(),
                cancel: Arc::clone(&cancel),
            });
        }
        // No Err path below: every request failure lands in the summary, so
        // the running entry is always removed again.
        let summary = self.run_drain(conn, &ticket, &cancel, on_event).await;
        {
            let mut store = lock(&self.store);
            store.running.retain(|r| r.id != ticket.id);
        }
        on_event(DrainEvent::Finished {
            summary: summary.clone(),
        });
        Ok(summary)
    }

    /// Ask a running drain of this window to stop (no further evictions).
    pub fn cancel(&self, window_label: &str, drain_id: &str) -> bool {
        let store = lock(&self.store);
        let Some(run) = store
            .running
            .iter()
            .find(|r| r.window_label == window_label && r.id == drain_id)
        else {
            return false;
        };
        run.cancel.store(true, Ordering::Relaxed);
        true
    }

    pub fn revoke(&self, drain_id: &str) -> bool {
        let mut store = lock(&self.store);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.id != drain_id);
        before != store.tickets.len()
    }

    /// Drop the window's tickets, cancel its running drains, bump its epoch.
    pub fn close_window(&self, window_label: &str) -> usize {
        let mut store = lock(&self.store);
        let epoch = store.window_epochs.entry(window_label.to_owned()).or_insert(0);
        *epoch = epoch.saturating_add(1);
        for run in store.running.iter().filter(|r| r.window_label == window_label) {
            run.cancel.store(true, Ordering::Relaxed);
        }
        let before = store.tickets.len();
        store.tickets.retain(|t| t.window_label != window_label);
        before - store.tickets.len()
    }

    /// Same for a cluster.
    pub fn close_cluster(&self, cluster_id: &str) -> usize {
        let mut store = lock(&self.store);
        let epoch = store.cluster_epochs.entry(cluster_id.to_owned()).or_insert(0);
        *epoch = epoch.saturating_add(1);
        for run in store.running.iter().filter(|r| r.cluster_id == cluster_id) {
            run.cancel.store(true, Ordering::Relaxed);
        }
        let before = store.tickets.len();
        store.tickets.retain(|t| t.cluster_id != cluster_id);
        before - store.tickets.len()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        lock(&self.store).tickets.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }

    /// The registered run: cordon, then the frozen pods in listing order.
    /// Never re-lists, never DELETEs, never uncordons (design D9).
    async fn run_drain(
        &self,
        conn: &Arc<ClusterConnection>,
        ticket: &DrainTicket,
        cancel: &Arc<AtomicBool>,
        on_event: &mut (dyn FnMut(DrainEvent) + Send),
    ) -> DrainSummary {
        let total = u32::try_from(ticket.pods.len()).unwrap_or(u32::MAX);
        on_event(DrainEvent::Started { total });
        let budget_secs = ticket
            .options
            .timeout_secs
            .unwrap_or(DRAIN_DEFAULT_TIMEOUT_SECS)
            .min(DRAIN_MAX_TIMEOUT_SECS);
        let budget = Duration::from_secs(u64::from(budget_secs)).min(self.limits.timeout_cap);
        let deadline = Instant::now() + budget;

        // Real cordon — the exact dry-run body, no dry-run flag. Failure ⇒
        // Aborted before any eviction; the node is left as it was.
        let node_ref = ResourceRef {
            group: String::new(),
            version: "v1".to_owned(),
            resource: "nodes".to_owned(),
            namespace: None,
            name: ticket.node.clone(),
        };
        let cordoned = match cordon_body(&ticket.node_uid) {
            Ok(body) => {
                let remaining = deadline.saturating_duration_since(Instant::now());
                let sent = tokio::time::timeout(
                    DRAIN_REQUEST_TIMEOUT.min(remaining),
                    send_mutation(
                        conn.client(),
                        &node_ref,
                        WireKind::PatchNode,
                        &body,
                        false,
                        "patch",
                    ),
                )
                .await;
                matches!(sent, Ok(Ok(r)) if !r.is_error && !r.failed && !r.over)
            }
            Err(_) => false,
        };
        if !cordoned {
            return DrainSummary {
                state: DrainState::Aborted,
                cordoned: false,
                results: not_attempted(ticket),
            };
        }
        on_event(DrainEvent::Cordoned);

        let mut results: Vec<PodResult> = Vec::with_capacity(ticket.pods.len());
        let mut aborted = false;
        let mut cancelled = false;
        let mut timed_out = false;
        for pod in &ticket.pods {
            if aborted || cancelled || timed_out {
                results.push(PodResult {
                    namespace: pod.namespace.clone(),
                    name: pod.name.clone(),
                    outcome: PodOutcome::NotAttempted,
                    attempts: 0,
                });
                continue;
            }
            let target = pod_ref(pod);
            let body = match eviction_body(pod, false) {
                Ok(body) => body,
                Err(_) => {
                    results.push(PodResult {
                        namespace: pod.namespace.clone(),
                        name: pod.name.clone(),
                        outcome: PodOutcome::Failed,
                        attempts: 0,
                    });
                    continue;
                }
            };
            let mut attempts: u32 = 0;
            let mut backoff = self.limits.retry_initial.min(self.limits.retry_max);
            let outcome = loop {
                // Cancel is checked before every request (design D9).
                if cancel.load(Ordering::Relaxed) {
                    cancelled = true;
                    break if attempts > 0 {
                        PodOutcome::Blocked
                    } else {
                        PodOutcome::NotAttempted
                    };
                }
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    timed_out = true;
                    break if attempts > 0 {
                        PodOutcome::Blocked
                    } else {
                        PodOutcome::NotAttempted
                    };
                }
                attempts += 1;
                let sent = tokio::time::timeout(
                    DRAIN_REQUEST_TIMEOUT.min(remaining),
                    send_mutation(conn.client(), &target, WireKind::Eviction, &body, false, "create"),
                )
                .await;
                let reply = match sent {
                    Ok(Ok(r)) => r,
                    // Transport/build failure: static token, next pod.
                    Ok(Err(_)) => break PodOutcome::Failed,
                    Err(_) => {
                        if Instant::now() >= deadline {
                            timed_out = true;
                            break if attempts > 0 {
                                PodOutcome::Blocked
                            } else {
                                PodOutcome::NotAttempted
                            };
                        }
                        break PodOutcome::Failed;
                    }
                };
                if reply.failed || reply.over {
                    break PodOutcome::Failed;
                }
                match reply.http {
                    200 | 201 => break PodOutcome::Evicted,
                    404 => break PodOutcome::Gone,
                    409 => break PodOutcome::Changed,
                    403 => {
                        // RBAC will not improve — nothing more is sent.
                        aborted = true;
                        break PodOutcome::Failed;
                    }
                    429 => {
                        on_event(DrainEvent::PodRetrying {
                            namespace: pod.namespace.clone(),
                            name: pod.name.clone(),
                            attempt: attempts,
                        });
                        // Doubling backoff, polled for cancel/deadline ≤50 ms.
                        let remaining = deadline.saturating_duration_since(Instant::now());
                        if remaining.is_zero() {
                            timed_out = true;
                            break PodOutcome::Blocked;
                        }
                        let nap_total = backoff.min(remaining);
                        let mut slept = Duration::ZERO;
                        let mut stopped = false;
                        while slept < nap_total {
                            if cancel.load(Ordering::Relaxed) {
                                stopped = true;
                                break;
                            }
                            let nap = CANCEL_POLL.min(nap_total - slept);
                            tokio::time::sleep(nap).await;
                            slept += nap;
                        }
                        if stopped || cancel.load(Ordering::Relaxed) {
                            cancelled = true;
                            break PodOutcome::Blocked;
                        }
                        if Instant::now() >= deadline {
                            timed_out = true;
                            break PodOutcome::Blocked;
                        }
                        backoff = backoff.saturating_mul(2).min(self.limits.retry_max);
                    }
                    _ => break PodOutcome::Failed,
                }
            };
            let result = PodResult {
                namespace: pod.namespace.clone(),
                name: pod.name.clone(),
                outcome,
                attempts,
            };
            on_event(DrainEvent::PodDone {
                result: result.clone(),
            });
            results.push(result);
        }
        let state = if aborted {
            DrainState::Aborted
        } else if cancelled {
            DrainState::Cancelled
        } else if timed_out {
            DrainState::TimedOut
        } else if results
            .iter()
            .all(|r| matches!(r.outcome, PodOutcome::Evicted | PodOutcome::Gone))
        {
            DrainState::Completed
        } else {
            DrainState::Incomplete
        };
        DrainSummary {
            state,
            cordoned: true,
            results,
        }
    }

    /// Store a new ticket, then evict the window's oldest over the per-window
    /// cap and the process-wide oldest over the total cap (mirrors
    /// `MutationSession::issue_ticket`). Expired tickets are pruned first.
    fn issue_ticket(
        &self,
        owner: &ManifestOwner,
        conn: &Arc<ClusterConnection>,
        epochs: Epochs,
        mut ticket: DrainTicket,
    ) -> Result<String, K8xError> {
        let mut store = lock(&self.store);
        if Self::epochs_of(&store, owner) != epochs {
            return Err(connection_changed());
        }
        let ttl = self.limits.ticket_ttl;
        store.tickets.retain(|t| t.created.elapsed() < ttl);
        store.next_id = store.next_id.saturating_add(1);
        ticket.id = format!("{DRAIN_ID_PREFIX}{}", store.next_id);
        ticket.conn = Arc::downgrade(conn);
        ticket.created = Instant::now();
        let id = ticket.id.clone();
        store.tickets.push(ticket);
        // Insertion order == age order: the first match is the oldest.
        while store
            .tickets
            .iter()
            .filter(|t| t.window_label == owner.window_label)
            .count()
            > self.limits.drains_per_window
        {
            if let Some(pos) = store
                .tickets
                .iter()
                .position(|t| t.window_label == owner.window_label)
            {
                store.tickets.remove(pos);
            } else {
                break;
            }
        }
        while store.tickets.len() > self.limits.drains_total {
            store.tickets.remove(0);
        }
        Ok(id)
    }

    fn epochs(&self, owner: &ManifestOwner) -> Epochs {
        Self::epochs_of(&lock(&self.store), owner)
    }

    fn epochs_of(store: &DrainStore, owner: &ManifestOwner) -> Epochs {
        Epochs {
            window: store.window_epochs.get(&owner.window_label).copied().unwrap_or(0),
            cluster: store.cluster_epochs.get(&owner.cluster_id).copied().unwrap_or(0),
        }
    }
}

// ---------------------------------------------------------------------------
// Private helpers — ticket store, narrow decodes, request bodies and static
// errors. Nothing here crosses IPC. The capped senders are shared with
// `mutation.rs` (pub(crate)); the error interpreter is drain-specific (the
// D9 status map differs from `interpret_mutation`).
// ---------------------------------------------------------------------------

/// One stored drain ticket: the frozen review (node uid + evictable pods in
/// listing order + the confirmed options). Never logged, never printed.
struct DrainTicket {
    id: String,
    /// Identity of the connection the preview ran against (`Weak`: a ticket
    /// never keeps a replaced connection alive; `ptr_eq` is exact).
    conn: Weak<ClusterConnection>,
    window_label: String,
    cluster_id: String,
    node: String,
    node_uid: String,
    options: DrainOptions,
    pods: Vec<FrozenPod>,
    created: Instant,
}

/// One frozen evictable pod (ns/name/uid only — the execute request path and
/// the uid precondition; nothing else is retained from the cluster).
struct FrozenPod {
    namespace: String,
    name: String,
    uid: String,
}

/// A registered running drain; its cancel flag is set by `cancel`,
/// `close_window` and `close_cluster`.
struct RunningDrain {
    id: String,
    window_label: String,
    cluster_id: String,
    node: String,
    cancel: Arc<AtomicBool>,
}

#[derive(Default)]
struct DrainStore {
    next_id: u64,
    /// Bumped by `close_window` / `close_cluster` (absent = 0).
    window_epochs: HashMap<String, u64>,
    cluster_epochs: HashMap<String, u64>,
    /// Insertion order (oldest first) — cap eviction scans from the front.
    tickets: Vec<DrainTicket>,
    running: Vec<RunningDrain>,
}

/// Epochs captured when a prepare starts; `issue_ticket` refuses when either
/// changed (a `close_window` / `close_cluster` ran in between).
#[derive(Clone, Copy, PartialEq, Eq)]
struct Epochs {
    window: u64,
    cluster: u64,
}

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Node names follow the object-name rules of `manifest::validate_object_name`
/// (path segments, not DNS) but the error names `node`. Static text — the
/// untrusted value is never echoed.
fn validate_node_name(name: &str) -> Result<(), K8xError> {
    let bytes = name.as_bytes();
    let valid = !bytes.is_empty()
        && bytes.len() <= MAX_OBJECT_NAME_LEN
        && name != "."
        && name != ".."
        && bytes
            .iter()
            .all(|&b| (0x21..=0x7E).contains(&b) && !matches!(b, b'/' | b'%' | b'?' | b'#' | b'\\'));
    if valid {
        Ok(())
    } else {
        Err(K8xError::IpcValidation(
            "invalid `node`: must be 1-253 ASCII graphic characters without '/', '%', '?', '#' or '\\' (and not '.' or '..')"
                .to_owned(),
        ))
    }
}

fn validate_drain_id(drain_id: &str) -> Result<(), K8xError> {
    if drain_id.trim().is_empty() {
        return Err(K8xError::IpcValidation(
            "`drainId` must not be empty — run a drain preview first and use its id".to_owned(),
        ));
    }
    if drain_id.chars().count() > MAX_DRAIN_ID_LEN {
        return Err(K8xError::IpcValidation(format!(
            "`drainId` is too long (max {MAX_DRAIN_ID_LEN} chars) — run a drain preview first and use its id"
        )));
    }
    Ok(())
}

/// Narrow wire shape of the node GET: uid + `spec.unschedulable` only.
#[derive(Deserialize)]
struct WireNode {
    metadata: WireNodeMeta,
    #[serde(default)]
    spec: WireNodeSpec,
}

#[derive(Deserialize)]
struct WireNodeMeta {
    uid: String,
}

#[derive(Deserialize, Default)]
struct WireNodeSpec {
    #[serde(default)]
    unschedulable: bool,
}

/// Narrow wire shape of the pod LIST. Only the classification facts become
/// values; every other key (annotations text, statuses, specs, …) is drained
/// through `IgnoredAny` and never held.
#[derive(Deserialize)]
struct WirePodList {
    items: Vec<WirePod>,
}

#[derive(Deserialize)]
struct WirePod {
    metadata: WirePodMeta,
    #[serde(default)]
    spec: WirePodSpec,
    #[serde(default)]
    status: WirePodStatus,
}

#[derive(Deserialize)]
struct WirePodMeta {
    name: String,
    namespace: String,
    uid: String,
    /// Presence only — the timestamp text is never decoded.
    #[serde(default, rename = "deletionTimestamp")]
    deletion_timestamp: Option<IgnoredAny>,
    /// Keys only — annotation VALUES (which can hold arbitrary text) are
    /// drained through `IgnoredAny`, never decoded into a String.
    #[serde(default)]
    annotations: HashMap<String, IgnoredAny>,
    #[serde(default, rename = "ownerReferences")]
    owner_references: Vec<WireOwnerRef>,
}

#[derive(Deserialize)]
struct WireOwnerRef {
    kind: String,
    #[serde(default)]
    controller: bool,
}

#[derive(Deserialize, Default)]
struct WirePodSpec {
    #[serde(default)]
    volumes: Vec<WireVolume>,
}

#[derive(Deserialize)]
struct WireVolume {
    /// Presence only — an `emptyDir`'s contents are never decoded.
    #[serde(default, rename = "emptyDir")]
    empty_dir: Option<IgnoredAny>,
}

#[derive(Deserialize, Default)]
struct WirePodStatus {
    #[serde(default)]
    phase: Option<String>,
}

/// Narrow decode of one listed pod → [`PodFacts`]. Identities are validated
/// like request targets (they become path segments at execute); anything
/// invalid fails closed with a static error (never echoes cluster text).
fn pod_facts(item: WirePod) -> Result<PodFacts, K8xError> {
    let meta = item.metadata;
    let reference = ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "pods".to_owned(),
        namespace: Some(meta.namespace.clone()),
        name: meta.name.clone(),
    };
    if reference.validate().is_err() {
        return Err(invalid_response());
    }
    if meta.uid.trim().is_empty() || meta.uid.chars().count() > MAX_OBJECT_NAME_LEN {
        return Err(invalid_response());
    }
    Ok(PodFacts {
        namespace: meta.namespace,
        name: meta.name,
        uid: meta.uid,
        phase: item.status.phase,
        terminating: meta.deletion_timestamp.is_some(),
        mirror: meta.annotations.contains_key(MIRROR_POD_ANNOTATION),
        controller_kind: meta
            .owner_references
            .into_iter()
            .find(|o| o.controller)
            .map(|o| o.kind),
        has_emptydir: item.spec.volumes.iter().any(|v| v.empty_dir.is_some()),
    })
}

fn pod_ref(pod: &FrozenPod) -> ResourceRef {
    ResourceRef {
        group: String::new(),
        version: "v1".to_owned(),
        resource: "pods".to_owned(),
        namespace: Some(pod.namespace.clone()),
        name: pod.name.clone(),
    }
}

/// The cordon merge-patch body (design D4): uid-guarded `unschedulable:true`.
/// Identical for the dry-run and the real request.
fn cordon_body(node_uid: &str) -> Result<Vec<u8>, K8xError> {
    serde_json::to_vec(&json!({
        "metadata": { "uid": node_uid },
        "spec": { "unschedulable": true }
    }))
    .map_err(|_| invalid_response())
}

/// The exact `policy/v1` Eviction body (design D9). The uid precondition
/// binds the eviction to the reviewed pod; the dry-run variant additionally
/// carries `deleteOptions.dryRun:["All"]` (the query flag is added by the
/// sender — BOTH are required, an eviction honouring only one would evict).
fn eviction_body(pod: &FrozenPod, dry_run: bool) -> Result<Vec<u8>, K8xError> {
    let delete_options = if dry_run {
        json!({ "dryRun": ["All"], "preconditions": { "uid": pod.uid } })
    } else {
        json!({ "preconditions": { "uid": pod.uid } })
    };
    serde_json::to_vec(&json!({
        "apiVersion": "policy/v1",
        "kind": "Eviction",
        "metadata": { "name": pod.name, "namespace": pod.namespace },
        "deleteOptions": delete_options
    }))
    .map_err(|_| invalid_response())
}

/// Narrow wire shape of an error `Status` body (≤ 64 KiB, capped by the
/// sender). Only `code`/`reason` are read; `message` is never decoded.
#[derive(Deserialize)]
struct WireStatus {
    #[serde(default)]
    code: Option<u16>,
    #[serde(default)]
    reason: Option<String>,
}

/// Static mapping of a failed capped reply (prepare dry-runs): rebuild a
/// `Status` whose `message` is always empty — the body only contributes the
/// `reason` token, and only within the cap (same pattern as
/// `mutation::interpret_mutation` / `discovery::status_from_capped_body`).
fn reply_error(reply: &MutationReply, verb: &'static str, resource: &str, ns: Option<&str>) -> K8xError {
    let wire = if reply.over || reply.failed {
        None
    } else {
        serde_json::from_slice::<WireStatus>(&reply.body)
            .ok()
            .filter(|w| matches!(w.code, None | Some(0)) || w.code == Some(reply.http))
    };
    let reason = wire.and_then(|w| w.reason).unwrap_or_default();
    let status = kube::core::Status {
        status: Some(kube::core::response::StatusSummary::Failure),
        code: reply.http,
        message: String::new(),
        metadata: None,
        reason,
        details: None,
    };
    map_kube_error(&kube::Error::Api(Box::new(status)), verb, resource, ns)
}

fn map_fetch(err: FetchError, verb: &'static str, resource: &str, cap: usize, what: &str) -> K8xError {
    match err {
        FetchError::Kube(e) => map_kube_error(&e, verb, resource, None),
        FetchError::TooLarge => response_too_large(what, cap),
        FetchError::Read => invalid_response(),
    }
}

fn not_attempted(ticket: &DrainTicket) -> Vec<PodResult> {
    ticket
        .pods
        .iter()
        .map(|p| PodResult {
            namespace: p.namespace.clone(),
            name: p.name.clone(),
            outcome: PodOutcome::NotAttempted,
            attempts: 0,
        })
        .collect()
}

fn too_many_pods() -> K8xError {
    K8xError::IpcValidation(format!(
        "too many pods on this node (max {MAX_DRAIN_PODS}) — drain refuses larger nodes; \
         cordon it and drain in smaller batches with kubectl"
    ))
}

/// The window reloaded or the cluster connection closed/was replaced while a
/// preview was in flight — no ticket is issued (static text, no input echo).
fn connection_changed() -> K8xError {
    K8xError::IpcValidation("cluster connection changed — review again".to_owned())
}

/// ONE static refusal for unknown / foreign / expired drain tickets (the
/// caller cannot distinguish them — no information leak, design §3.4).
fn confirm_refusal() -> K8xError {
    K8xError::IpcValidation(
        "unknown or expired drain confirmation — run the drain preview again and retry".to_owned(),
    )
}

fn already_running() -> K8xError {
    K8xError::IpcValidation(
        "a drain of this node is already running — wait for it to finish or cancel it first".to_owned(),
    )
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
