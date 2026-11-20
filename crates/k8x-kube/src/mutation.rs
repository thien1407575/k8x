//! Confirmed mutations: delete / scale / rollout restart + RBAC preflight
//! (CS-12-1, Zone B).
//!
//! Frozen contract: `openspec/changes/cs-12-mutations/design.md` §3.1 —
//! pinned by `crates/k8x-kube/tests/mutation.rs`. Implementers MUST NOT
//! change signatures, constants, wire names or the request shapes below.
//! cs-p1-hardening B1 (CS-12 review L2) added `metadata.uid` to the
//! scale/restart bodies; the amended tests pin the new shapes.
//!
//! Rules (implementer):
//! - the client is the window's existing [`ClusterConnection`] — never a new
//!   client, never kubeconfig `current-context`, never a `kubectl` child;
//! - every request field is validated BEFORE any request
//!   ([`MutationPrepareRequest::validate`] / confirm id checks);
//! - `mutation_access`: one SelfSubjectAccessReview POST per APPLICABLE
//!   action (design §3.1 table — exact `resourceAttributes`), capped response
//!   read ([`MAX_SSAR_RESPONSE_BYTES`]); any failure to evaluate one review is
//!   [`Access::Unknown`] (fail-open for display — the API server enforces
//!   RBAC at execute); never an `Err` except for validation;
//! - `prepare`: ONE capped GET of the object (`discovery::fetch_capped`,
//!   narrow decode of metadata/spec fields only — Secret `data` is never read
//!   into a String), then ONE server-side dry-run of the exact mutation
//!   request; only a 2xx dry-run issues a confirm ticket. The ticket stores the
//!   exact method/path/content-type/body that was dry-run; `execute` sends the
//!   same bytes without the dry-run flag;
//! - delete: `DELETE <collection>/<name>`, `Content-Type: application/json`,
//!   body `DeleteOptions` with `propagationPolicy: "Background"` and
//!   `preconditions.uid` = the uid read by the GET (+ `dryRun: ["All"]` on the
//!   dry-run only); no `gracePeriodSeconds` (object default). `ForceDelete`
//!   (pods only, maintainer ruling 2026-11-15) is the same request plus
//!   `gracePeriodSeconds: 0`; the ticket stores the exact body, so execute can
//!   never upgrade a normal-delete ticket to force (or downgrade one);
//! - scale: `PATCH <collection>/<name>/scale?[dryRun=All&]fieldManager=k8x`,
//!   `application/merge-patch+json`, body exactly
//!   `{"metadata":{"uid":"<uid from the GET>"},"spec":{"replicas":N}}` —
//!   the uid binds the patch to the reviewed object: a stale uid (deleted and
//!   recreated) is refused on the scale subresource with 409 `Conflict` or
//!   422 `Invalid` (both observed on kind v1.33; spec-owner rulings, design
//!   D-B1 amendments 1–2 — cs-p1-hardening B1);
//! - restart: `PATCH <collection>/<name>?[dryRun=All&]fieldManager=k8x`,
//!   `application/strategic-merge-patch+json`, body exactly
//!   `{"metadata":{"uid":"<uid from the GET>"},"spec":{"template":{"metadata":
//!   {"annotations":{RESTARTED_AT_ANNOTATION:"<UTC RFC 3339, seconds, Z>"}}}}}`
//!   — same uid binding; timestamp taken once in `prepare`; a paused
//!   Deployment is refused after the GET (no dry-run);
//! - tickets: single use, bound to window + cluster + connection identity
//!   (`Weak`, `ptr_eq`) + window/cluster epochs captured before the first
//!   await (same pattern as `manifest::ManifestSession`); refusals send zero
//!   requests and keep the ticket; expired ⇒ discarded; every execute attempt
//!   with a valid ticket consumes it;
//! - every await bounded by the caller's `timeout` (static `timeout` error);
//!   2xx bodies ≤ [`MAX_MUTATION_RESPONSE_BYTES`] are drained and discarded,
//!   error bodies ≤ `error::MAX_ERROR_BODY_BYTES` contribute only the `reason`
//!   token; 409 ⇒ static [`OBJECT_CHANGED_HINT`]; 422 ⇒ reason `Invalid`;
//!   others ⇒ `map_kube_error` with a rebuilt `Status` whose message is empty;
//! - errors never echo a server `message`, URL, header, token or body;
//!   tracing = ids, GVR, namespace, name, action, outcome, counts only.
//!   This crate has no tracing dependency: the IPC glue (`k8x-app::mutation`)
//!   logs ids/GVR/counts only.

use std::collections::HashMap;
use std::pin::Pin;
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

use http_body::Body as _;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use kube::core::params::{DeleteParams, Patch, PatchParams, PostParams, Preconditions, PropagationPolicy};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::client::ClusterConnection;
use crate::discovery::{
    CappedGet, ClusterDiscovery, FetchError, fetch_capped, request_timeout, response_too_large,
};
use crate::error::{MAX_ERROR_BODY_BYTES, map_kube_error, status_reason_token};
use crate::manifest::{ManifestOwner, ResourceRef};
use crate::sanitize::sanitize_capped;

/// Bound on one prepare step (GET, dry-run) and on one execute request.
pub const MUTATION_TIMEOUT: Duration = Duration::from_secs(15);
/// Bound on the whole access check (all SSARs).
pub const ACCESS_TIMEOUT: Duration = Duration::from_secs(10);
/// Cap on the object GET read by `prepare` (narrow decode).
pub const MAX_MUTATION_GET_BYTES: usize = 4 * 1024 * 1024;
/// Cap on a 2xx mutation / dry-run response body (drained, never decoded).
pub const MAX_MUTATION_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
/// Cap on one SelfSubjectAccessReview response body.
pub const MAX_SSAR_RESPONSE_BYTES: usize = 64 * 1024;
/// Highest replica count accepted by `scale` (fat-finger guard — design Q4).
pub const MAX_SCALE_REPLICAS: u32 = 1000;
/// CS-22 D3 / T5: serialized cap on one undo revision's pod template.
pub const MAX_UNDO_TEMPLATE_BYTES: usize = 256 * 1024;
/// `fieldManager` of every k8x PATCH (same as CS-09).
pub const FIELD_MANAGER: &str = "k8x";
/// Pod-template annotation written by rollout restart (kubectl-compatible).
pub const RESTARTED_AT_ANNOTATION: &str = "kubectl.kubernetes.io/restartedAt";
/// Confirm ticket ids are `c-<n>`.
pub const CONFIRM_ID_PREFIX: &str = "c-";
pub const MAX_CONFIRM_ID_LEN: usize = 64;
/// A confirm ticket lives this long after `prepare`.
pub const CONFIRM_TTL: Duration = Duration::from_secs(120);
pub const CONFIRMS_PER_WINDOW_CAP: usize = 4;
pub const CONFIRMS_CAP: usize = 16;
pub const MAX_CLUSTER_ID_CHARS: usize = 253;
/// Caps on the controller owner summary shown as blast radius.
pub const MAX_OWNER_KIND_CHARS: usize = 63;
pub const MAX_OWNER_NAME_CHARS: usize = 253;
/// Hint of every 409 from a dry-run or execute (uid precondition, conflict).
pub const OBJECT_CHANGED_HINT: &str =
    "the object changed since it was reviewed (updated, or deleted and recreated) — review again";
/// `(group, version, resource)` accepted by `scale`.
pub const SCALABLE: [(&str, &str, &str); 3] = [
    ("apps", "v1", "deployments"),
    ("apps", "v1", "statefulsets"),
    ("apps", "v1", "replicasets"),
];
/// `(group, version, resource)` accepted by `restart`.
pub const RESTARTABLE: [(&str, &str, &str); 3] = [
    ("apps", "v1", "deployments"),
    ("apps", "v1", "statefulsets"),
    ("apps", "v1", "daemonsets"),
];

/// SelfSubjectAccessReview collection (design D2).
const SSAR_PATH: &str = "/apis/authorization.k8s.io/v1/selfsubjectaccessreviews";

/// What to do with the target. Untrusted (IPC). Wire:
/// `{"type":"delete"}` | `{"type":"forceDelete"}` (pods only, grace period 0) |
/// `{"type":"scale","replicas":N}` | `{"type":"restart"}`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "type", rename_all = "camelCase", deny_unknown_fields)]
pub enum MutationAction {
    Delete,
    /// Delete with `gracePeriodSeconds: 0`; pods only
    /// ([`supports_force_delete`]); still dry-run first and uid-preconditioned.
    ForceDelete,
    Scale {
        replicas: u32,
    },
    Restart,
    /// CS-22: roll a Deployment / StatefulSet / DaemonSet back to a recorded
    /// revision (`revision >= 1`). JSON-patch `replace /spec/template`.
    Undo {
        /// CS-05: specta forbids BigInt-family types (u64); the override only
        /// changes the TS type to `number` — the JSON wire value is unchanged
        /// (`{"type":"undo","revision":N}`). Rust logic keeps `u64`.
        #[specta(type = u32)]
        revision: u64,
    },
    /// CS-22: `spec.unschedulable = true` on a `v1` node (cluster-scoped).
    Cordon,
    /// CS-22: `spec.unschedulable = false` on a `v1` node.
    Uncordon,
}

/// Action without parameters (access matrix, `supports`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MutationKind {
    Delete,
    Scale,
    Restart,
    /// CS-22 (`Undo`).
    Undo,
    /// CS-22 (`Cordon` and `Uncordon`).
    Cordon,
}

impl MutationAction {
    #[must_use]
    pub fn kind(&self) -> MutationKind {
        match self {
            MutationAction::Delete | MutationAction::ForceDelete => MutationKind::Delete,
            MutationAction::Scale { .. } => MutationKind::Scale,
            MutationAction::Restart => MutationKind::Restart,
            MutationAction::Undo { .. } => MutationKind::Undo,
            MutationAction::Cordon | MutationAction::Uncordon => MutationKind::Cordon,
        }
    }
}

/// Result of one access review.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Access {
    /// SSAR `status.allowed == true`.
    Allowed,
    /// SSAR `status.allowed == false` — the UI disables the action.
    Denied,
    /// The review could not be evaluated (any failure) — fail-open for
    /// display; the API server still enforces RBAC at execute.
    Unknown,
    /// The action does not apply to this resource (`supports` is false).
    NotApplicable,
}

/// Result of `resource_mutation_access`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MutationAccess {
    pub delete: Access,
    pub scale: Access,
    pub restart: Access,
}

/// `resource_mutation_prepare` request. Untrusted (IPC).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MutationPrepareRequest {
    pub cluster_id: String,
    pub target: ResourceRef,
    pub action: MutationAction,
}

impl MutationPrepareRequest {
    /// `clusterId` non-blank ≤ [`MAX_CLUSTER_ID_CHARS`] chars → `target.validate()`
    /// → namespace rule: cordon / uncordon (CS-22) on a `v1/nodes` target must
    /// have NO namespace (error names `namespace`); every other action requires
    /// `target.namespace` to be `Some` (cluster-scoped objects are refused) →
    /// `supports(target, action.kind())` → scale `replicas` ≤ [`MAX_SCALE_REPLICAS`]
    /// → undo `revision >= 1` (CS-22, names `revision`). `ForceDelete` additionally
    /// requires [`supports_force_delete`] (else `IpcValidation` naming `action`).
    /// `IpcValidation` naming the field
    /// (`clusterId` | target field | `namespace` | `action` | `replicas` | `revision`).
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] on the first invalid field.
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
        self.target.validate()?;
        let cordon_family = matches!(self.action, MutationAction::Cordon | MutationAction::Uncordon);
        if cordon_family {
            // D2: nodes are cluster-scoped; a cordon target must not carry a
            // namespace. Only a node-shaped GVR reaches this refusal — any other
            // resource falls through to the `supports` check (names `action`).
            if self.target.namespace.is_some() && is_node_gvr(&self.target) {
                return Err(K8xError::IpcValidation(
                    "`namespace` must be absent for cordon/uncordon — nodes are cluster-scoped (v1/nodes)"
                        .to_owned(),
                ));
            }
        } else if self.target.namespace.is_none() {
            return Err(namespace_required());
        }
        if !supports(&self.target, self.action.kind()) {
            return Err(K8xError::IpcValidation(
                "this action is not supported for the target resource — scale needs apps/v1 \
                 deployments/statefulsets/replicasets; restart needs apps/v1 \
                 deployments/statefulsets/daemonsets"
                    .to_owned(),
            ));
        }
        if matches!(self.action, MutationAction::ForceDelete) && !supports_force_delete(&self.target) {
            return Err(K8xError::IpcValidation(
                "forceDelete is a pods-only action — use a namespaced core v1 pods target".to_owned(),
            ));
        }
        if let MutationAction::Scale { replicas } = self.action
            && replicas > MAX_SCALE_REPLICAS
        {
            return Err(K8xError::IpcValidation(format!(
                "`replicas` is too large (max {MAX_SCALE_REPLICAS}) — pick a smaller replica count"
            )));
        }
        if let MutationAction::Undo { revision } = self.action
            && revision == 0
        {
            return Err(K8xError::IpcValidation(
                "`revision` must be at least 1 — pick a revision from the rollout history".to_owned(),
            ));
        }
        Ok(())
    }
}

/// `resource_mutation_execute` request. Untrusted (IPC). Carries no target,
/// action or parameter: the ticket holds exactly what was reviewed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MutationExecuteRequest {
    pub cluster_id: String,
    pub confirm_id: String,
}

/// The object's controller (`ownerReferences[controller=true]`), sanitized:
/// kind ≤ [`MAX_OWNER_KIND_CHARS`], name ≤ [`MAX_OWNER_NAME_CHARS`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OwnerSummary {
    pub kind: String,
    pub name: String,
}

/// Result of a successful `prepare` (dry-run accepted): what the confirm
/// dialog shows. Contains no object content beyond these fields.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MutationPlan {
    pub confirm_id: String,
    pub action: MutationAction,
    /// Sanitized `kind` of the object (≤ 63 chars).
    pub kind: String,
    pub namespace: String,
    pub name: String,
    /// Blast radius: the controller that will recreate / reconcile it.
    pub controller: Option<OwnerSummary>,
    /// `spec.replicas` read by the GET (scalable kinds only, else `None`).
    pub current_replicas: Option<u32>,
    /// `metadata.deletionTimestamp` is set (already being deleted).
    pub terminating: bool,
    /// Seconds until the ticket expires (= `CONFIRM_TTL` at issue time).
    pub expires_in_secs: u32,
}

/// Result of a successful `execute`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct MutationDone {
    pub action: MutationAction,
    pub namespace: String,
    pub name: String,
}

/// Ticket limits (`Default` = the constants).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct MutationLimits {
    pub confirms_per_window: usize,
    pub confirms_total: usize,
    pub confirm_ttl: Duration,
}

impl Default for MutationLimits {
    fn default() -> Self {
        Self {
            confirms_per_window: CONFIRMS_PER_WINDOW_CAP,
            confirms_total: CONFIRMS_CAP,
            confirm_ttl: CONFIRM_TTL,
        }
    }
}

/// Is `kind` offered for `target`? Delete: any namespaced target. Scale:
/// [`SCALABLE`] and namespaced. Restart: [`RESTARTABLE`] and namespaced.
/// Undo (CS-22): namespaced and listed in [`crate::rollout::ROLLOUT_KINDS`].
/// Cordon (CS-22, covers `Uncordon`): exactly core `v1/nodes` with no
/// namespace — the ONLY cluster-scoped relaxation (design D2). Every other
/// cluster-scoped target (`namespace: None`) supports nothing.
#[must_use]
pub fn supports(target: &ResourceRef, kind: MutationKind) -> bool {
    if matches!(kind, MutationKind::Cordon) {
        return is_node(target);
    }
    if target.namespace.is_none() {
        return false;
    }
    let listed = |list: &[(&str, &str, &str)]| {
        list.iter()
            .any(|&(g, v, r)| g == target.group && v == target.version && r == target.resource)
    };
    match kind {
        MutationKind::Delete => true,
        MutationKind::Scale => listed(&SCALABLE),
        MutationKind::Restart => listed(&RESTARTABLE),
        MutationKind::Undo => listed(&crate::rollout::ROLLOUT_KINDS),
        MutationKind::Cordon => false,
    }
}

/// Is `target` exactly core `v1/nodes` (group/version/resource only, namespace
/// not considered)? Used by `validate` to name `namespace` when a cordon target
/// wrongly carries one.
fn is_node_gvr(target: &ResourceRef) -> bool {
    target.group.is_empty() && target.version == "v1" && target.resource == "nodes"
}

/// Is `target` the cluster-scoped core `v1/nodes` (no namespace)? The only
/// cluster-scoped target CS-22 relaxes, and only for cordon / uncordon (D2).
fn is_node(target: &ResourceRef) -> bool {
    target.namespace.is_none() && is_node_gvr(target)
}

/// Is force delete (`gracePeriodSeconds: 0`) offered for `target`? Only
/// namespaced core `v1` `pods`.
#[must_use]
pub fn supports_force_delete(target: &ResourceRef) -> bool {
    target.namespace.is_some()
        && target.group.is_empty()
        && target.version == "v1"
        && target.resource == "pods"
}

/// Cluster-scoped objects that are never deletable from k8x (CS-28 design
/// D4): namespaces `default`, `kube-system`, `kube-public`, `kube-node-lease`;
/// ClusterRoles / ClusterRoleBindings named `cluster-admin` or `system:*`.
pub const PROTECTED_NAMESPACES: [&str; 4] = ["default", "kube-system", "kube-public", "kube-node-lease"];

/// Is `target` on the protected list (CS-28 design D4)? Pure; ignores
/// `target.namespace` and the version, matches group + resource + name.
#[must_use]
pub fn protected_cluster_object(target: &ResourceRef) -> bool {
    // Core-group namespaces only: a lookalike group/resource is not protected.
    if target.group.is_empty()
        && target.resource == "namespaces"
        && PROTECTED_NAMESPACES.contains(&target.name.as_str())
    {
        return true;
    }
    // System RBAC: exact group + resource, `cluster-admin` or `system:*`
    // (version ignored; `cluster-admins` / `systemx:` are NOT protected).
    target.group == "rbac.authorization.k8s.io"
        && matches!(target.resource.as_str(), "clusterroles" | "clusterrolebindings")
        && (target.name == "cluster-admin" || target.name.starts_with("system:"))
}

/// Proof that a target is a cluster-scoped, deletable, unprotected object:
/// the ONLY way to reach the cluster-scoped delete path (CS-28 design D1/D2).
/// The field is private — it cannot be forged outside [`Self::verify`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClusterScopeProof {
    target: ResourceRef,
}

impl ClusterScopeProof {
    /// Pure, zero requests. `target.validate()` → `namespace` is `None` →
    /// the exact `(group, version, resource)` is in `discovery.resources`,
    /// its group/version is not in `stale_group_versions`, `namespaced` is
    /// `false` and `verbs` contains `delete` → not
    /// [`protected_cluster_object`]. Fail closed. `IpcValidation` naming the
    /// field: `namespace` (given, or the resource is namespaced) | `resource`
    /// (unknown or stale in discovery) | `action` (no `delete` verb) | `name`
    /// (protected object) | the `validate()` field.
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] as above.
    pub fn verify(discovery: &ClusterDiscovery, target: &ResourceRef) -> Result<Self, K8xError> {
        // Pure, zero requests. Fail closed at the first unmet condition; the
        // error names the offending field (design D1). Untrusted input is never
        // echoed — every message below is static.
        target.validate()?;
        if target.namespace.is_some() {
            return Err(K8xError::IpcValidation(
                "`namespace` must be absent for a cluster-scoped delete — use the namespaced delete path"
                    .to_owned(),
            ));
        }
        // The exact (group, version, resource) must be present in discovery.
        let Some(info) = discovery.resources.iter().find(|r| {
            r.group == target.group && r.version == target.version && r.resource == target.resource
        }) else {
            return Err(scope_resource_unknown());
        };
        // A stale (unavailable aggregated) group/version is not trusted (Q6).
        if discovery.stale_group_versions.contains(&target.api_version()) {
            return Err(scope_resource_unknown());
        }
        // A namespaced kind with a missing namespace is NOT cluster-scoped:
        // refuse it as `namespace`, never turn it into a cluster-wide request.
        if info.namespaced {
            return Err(K8xError::IpcValidation(
                "`namespace` is required — this resource is namespaced, not cluster-scoped".to_owned(),
            ));
        }
        if !info.verbs.iter().any(|v| v == "delete") {
            return Err(K8xError::IpcValidation(
                "`action` delete is not offered by the API for this resource".to_owned(),
            ));
        }
        if protected_cluster_object(target) {
            return Err(K8xError::IpcValidation(
                "`name` is a protected system object — k8x does not delete it".to_owned(),
            ));
        }
        Ok(Self {
            target: target.clone(),
        })
    }

    /// The verified target.
    #[must_use]
    pub fn target(&self) -> &ResourceRef {
        &self.target
    }
}

/// RBAC preflight for a verified cluster-scoped target: ONE
/// SelfSubjectAccessReview (`verb: delete`, group/resource/name, NO
/// `namespace` key). `scale`/`restart` are [`Access::NotApplicable`] with no
/// request; any failure of the review is [`Access::Unknown`].
pub async fn mutation_access_cluster_scoped(
    conn: &ClusterConnection,
    proof: &ClusterScopeProof,
    timeout: Duration,
) -> MutationAccess {
    // The proof already validated the target (zero-request path on refusal).
    // ONE review for `delete`; scale/restart never apply on the cluster path
    // (D5/D8) — no request for them.
    let run = async {
        match cluster_ssar_allowed(conn.client(), proof.target()).await {
            Some(true) => Access::Allowed,
            Some(false) => Access::Denied,
            None => Access::Unknown,
        }
    };
    // The whole check is bounded by `timeout`; on timeout the review is
    // Unknown (fail-open for display — the API server enforces RBAC).
    let delete = tokio::time::timeout(timeout, run)
        .await
        .unwrap_or(Access::Unknown);
    MutationAccess {
        delete,
        scale: Access::NotApplicable,
        restart: Access::NotApplicable,
    }
}

/// RBAC preflight for every applicable action of `target` (design §3.1:
/// delete ⇒ `delete <resource>`; scale ⇒ `patch <resource>/scale`; restart ⇒
/// `patch <resource>`; group/namespace/name exact). Not applicable ⇒
/// [`Access::NotApplicable`] with no request.
///
/// # Errors
/// Only [`K8xError::IpcValidation`] (invalid or cluster-scoped target) —
/// zero requests. Review failures are [`Access::Unknown`].
pub async fn mutation_access(
    conn: &ClusterConnection,
    target: &ResourceRef,
    timeout: Duration,
) -> Result<MutationAccess, K8xError> {
    // Pure validation first: zero requests on any failure (T1).
    target.validate()?;
    if target.namespace.is_none() {
        return Err(namespace_required());
    }
    let applicable = [
        supports(target, MutationKind::Delete),
        supports(target, MutationKind::Scale),
        supports(target, MutationKind::Restart),
    ];
    let review = |verb: &'static str, sub: Option<&'static str>| async move {
        match ssar_allowed(conn.client(), target, verb, sub).await {
            Some(true) => Access::Allowed,
            Some(false) => Access::Denied,
            None => Access::Unknown,
        }
    };
    let run = async {
        let delete = if applicable[0] {
            review("delete", None).await
        } else {
            Access::NotApplicable
        };
        let scale = if applicable[1] {
            review("patch", Some("scale")).await
        } else {
            Access::NotApplicable
        };
        let restart = if applicable[2] {
            review("patch", None).await
        } else {
            Access::NotApplicable
        };
        MutationAccess {
            delete,
            scale,
            restart,
        }
    };
    // The WHOLE check is bounded by `timeout`; on timeout every pending
    // review is Unknown (fail-open for display — D2).
    Ok(tokio::time::timeout(timeout, run)
        .await
        .unwrap_or(MutationAccess {
            delete: if applicable[0] {
                Access::Unknown
            } else {
                Access::NotApplicable
            },
            scale: if applicable[1] {
                Access::Unknown
            } else {
                Access::NotApplicable
            },
            restart: if applicable[2] {
                Access::Unknown
            } else {
                Access::NotApplicable
            },
        }))
}

/// CS-22: access matrix of the workload / node operations (separate from
/// [`MutationAccess`], which is frozen by CS-12).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct OpsAccess {
    /// `patch <resource>` (deploy / sts / ds) — rollout undo.
    pub undo: Access,
    /// `patch nodes` — cordon / uncordon.
    pub cordon: Access,
    /// `patch nodes` + `list pods` + `create pods/eviction` — drain.
    pub drain: Access,
}

/// CS-22 access matrix of the workload / node operations (design §3.3),
/// separate from [`MutationAccess`] (frozen by CS-12). Rollout target ⇒ `undo`
/// = SSAR `patch <resource>` (group/namespace/name exact), cordon/drain
/// `NotApplicable`. Node (`v1/nodes`, no namespace) ⇒ `cordon` = SSAR
/// `patch nodes` (name exact); `drain` = AND of `patch nodes`, `list pods` and
/// `create pods/eviction` (all-namespaces: no namespace/group attribute) — any
/// `Denied` ⇒ `Denied`, all `Allowed` ⇒ `Allowed`, else `Unknown`. Anything
/// else ⇒ all `NotApplicable`, zero requests. Same rules as CS-12 D2: capped
/// 64 KiB reads, fail-open `Unknown`, the WHOLE check bounded by `timeout`.
///
/// # Errors
/// Only [`K8xError::IpcValidation`] (invalid target) — zero requests. Review
/// failures are [`Access::Unknown`], never an `Err`.
pub async fn ops_access(
    conn: &ClusterConnection,
    target: &ResourceRef,
    timeout: Duration,
) -> Result<OpsAccess, K8xError> {
    // Pure validation first: zero requests on any failure.
    target.validate()?;
    let node = is_node(target);
    let undo_applicable = supports(target, MutationKind::Undo);
    if !node && !undo_applicable {
        return Ok(OpsAccess {
            undo: Access::NotApplicable,
            cordon: Access::NotApplicable,
            drain: Access::NotApplicable,
        });
    }
    let run = async {
        if undo_applicable {
            let undo = access_of(ssar_allowed(conn.client(), target, "patch", None).await);
            return OpsAccess {
                undo,
                cordon: Access::NotApplicable,
                drain: Access::NotApplicable,
            };
        }
        // Node: the `patch nodes` review is shared by cordon and drain (3 SSARs
        // total). `list pods` / `create pods/eviction` are all-namespaces: no
        // namespace, group or name attribute.
        let patch_nodes = ssar_review(
            conn.client(),
            node_attrs("patch", "nodes", None, Some(&target.name)),
        )
        .await;
        let list_pods = ssar_review(conn.client(), node_attrs("list", "pods", None, None)).await;
        let evict = ssar_review(
            conn.client(),
            node_attrs("create", "pods", Some("eviction"), None),
        )
        .await;
        OpsAccess {
            undo: Access::NotApplicable,
            cordon: access_of(patch_nodes),
            drain: drain_access([patch_nodes, list_pods, evict]),
        }
    };
    // The WHOLE check is bounded by `timeout`; on timeout every applicable
    // review is Unknown (fail-open for display — D2).
    Ok(tokio::time::timeout(timeout, run).await.unwrap_or(OpsAccess {
        undo: if undo_applicable {
            Access::Unknown
        } else {
            Access::NotApplicable
        },
        cordon: if node {
            Access::Unknown
        } else {
            Access::NotApplicable
        },
        drain: if node {
            Access::Unknown
        } else {
            Access::NotApplicable
        },
    }))
}

/// Map one SSAR outcome to an [`Access`] (fail-open `Unknown`).
fn access_of(review: Option<bool>) -> Access {
    match review {
        Some(true) => Access::Allowed,
        Some(false) => Access::Denied,
        None => Access::Unknown,
    }
}

/// AND of the three drain reviews: any `Denied` ⇒ `Denied`, all `Allowed` ⇒
/// `Allowed`, else `Unknown` (design §3.3).
fn drain_access(reviews: [Option<bool>; 3]) -> Access {
    if reviews.contains(&Some(false)) {
        Access::Denied
    } else if reviews.iter().all(|r| *r == Some(true)) {
        Access::Allowed
    } else {
        Access::Unknown
    }
}

/// `resourceAttributes` of a cluster-scoped node review: no namespace / group
/// (core); `name` only when the review is object-specific (`patch nodes`).
fn node_attrs(
    verb: &str,
    resource: &str,
    subresource: Option<&str>,
    name: Option<&str>,
) -> serde_json::Map<String, Value> {
    let mut attrs = serde_json::Map::new();
    attrs.insert("verb".to_owned(), json!(verb));
    attrs.insert("resource".to_owned(), json!(resource));
    if let Some(sub) = subresource {
        attrs.insert("subresource".to_owned(), json!(sub));
    }
    if let Some(name) = name {
        attrs.insert("name".to_owned(), json!(name));
    }
    attrs
}

/// Single-use confirm tickets (one per successful `prepare`). Over a cap the
/// OLDEST ticket of the same window (then process-wide) is evicted. Bodies
/// are stored as the exact compact JSON bytes of the reviewed request.
pub struct MutationSession {
    limits: MutationLimits,
    store: Mutex<TicketStore>,
}

impl std::fmt::Debug for MutationSession {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        // Manual on purpose: ticket bodies are request payloads — never printed.
        f.debug_struct("MutationSession")
            .field("limits", &self.limits)
            .field("confirms", &self.len())
            .finish()
    }
}

impl Default for MutationSession {
    fn default() -> Self {
        Self {
            limits: MutationLimits::default(),
            store: Mutex::new(TicketStore::default()),
        }
    }
}

impl MutationSession {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_limits(limits: MutationLimits) -> Self {
        Self {
            limits,
            store: Mutex::new(TicketStore::default()),
        }
    }

    /// Validate → GET (narrow) → dry-run of the exact request → ticket.
    /// `owner.cluster_id` must equal `request.cluster_id` (else
    /// `IpcValidation` naming `clusterId`, zero requests).
    ///
    /// # Errors
    /// Validation (zero requests); paused Deployment on restart (GET only);
    /// mapped API errors (`"get"` for the GET, `"delete"`/`"patch"` for the
    /// dry-run); 409 ⇒ `Conflict` + [`OBJECT_CHANGED_HINT`]; 422 ⇒ reason
    /// `Invalid`; `response too large`; `timeout`. No ticket on any error.
    pub async fn prepare(
        &self,
        conn: &Arc<ClusterConnection>,
        owner: ManifestOwner,
        request: &MutationPrepareRequest,
        timeout: Duration,
    ) -> Result<MutationPlan, K8xError> {
        // Everything below is pure until the GET: refusals send nothing.
        request.validate()?;
        if owner.cluster_id != request.cluster_id {
            return Err(K8xError::IpcValidation(
                "`clusterId` does not match this window's cluster — reopen the dialog and retry".to_owned(),
            ));
        }
        let target = &request.target;
        // Captured before any await: a window reload / cluster close during
        // the GET + dry-run makes `issue_ticket` refuse (CS-09 M1/L1).
        let epochs = self.epochs(&owner);

        // ONE capped GET of the object (its own timeout budget), narrow decode.
        // The raw bytes are kept for undo's current-template comparison (D3).
        let get = async {
            let bytes = fetch_capped(
                conn.client(),
                &target.collection_path(),
                CappedGet::Get(&target.name),
                None,
                MAX_MUTATION_GET_BYTES,
            )
            .await
            .map_err(|e| get_fetch_error(e, target))?;
            let obj = narrow_decode(&bytes)?;
            Ok((bytes, obj))
        };
        let (get_bytes, obj) = tokio::time::timeout(timeout, get)
            .await
            .map_err(|_| request_timeout())??;

        // A paused Deployment is refused after the GET, before any dry-run
        // (kubectl refuses too — design D5; undo as restart, CS-22 D3).
        if matches!(
            request.action,
            MutationAction::Restart | MutationAction::Undo { .. }
        ) && obj.paused
        {
            return Err(K8xError::IpcValidation(
                "the workload is paused — resume it (`kubectl rollout resume`) before a restart".to_owned(),
            ));
        }

        // The exact request body, built once. Undo resolves its revision from
        // the owned history LIST (its own timeout budget, D3); the restart
        // timestamp is taken here (once) and stored in the ticket, so execute
        // replays it byte-for-byte (D5).
        let reviewed = match request.action {
            MutationAction::Undo { revision } => {
                let run = undo_reviewed(conn.client(), target, &get_bytes, &obj.uid, revision);
                tokio::time::timeout(timeout, run)
                    .await
                    .map_err(|_| request_timeout())??
            }
            action => {
                let stamp = Timestamp::now().strftime("%Y-%m-%dT%H:%M:%SZ").to_string();
                mutation_body(action, &obj, &stamp)?
            }
        };
        let verb = action_verb(request.action);

        // ONE server-side dry-run of the exact request (its own timeout budget).
        let dry = async {
            let reply =
                send_mutation(conn.client(), target, reviewed.wire, &reviewed.body, true, verb).await?;
            interpret_mutation(reply, verb, target)
        };
        tokio::time::timeout(timeout, dry)
            .await
            .map_err(|_| request_timeout())??;

        let confirm_id = self.issue_ticket(&owner, conn, epochs, target, request.action, reviewed)?;
        Ok(MutationPlan {
            confirm_id,
            action: request.action,
            kind: obj.kind,
            namespace: target.namespace.clone().unwrap_or_default(),
            name: target.name.clone(),
            controller: obj.controller,
            current_replicas: if supports(target, MutationKind::Scale) {
                obj.replicas
            } else {
                None
            },
            terminating: obj.terminating,
            expires_in_secs: u32::try_from(self.limits.confirm_ttl.as_secs()).unwrap_or(u32::MAX),
        })
    }

    /// Cluster-scoped counterpart of [`Self::prepare`] (CS-28 design D2):
    /// `request.target` must equal `proof.target()` and `request.action` must
    /// be `Delete` (else `IpcValidation` naming `target` / `action`, zero
    /// requests); `owner.cluster_id` must equal `request.cluster_id`. ONE
    /// capped GET of `<collection>/<name>` (a response whose
    /// `metadata.namespace` is set is refused — `invalid response`, no
    /// dry-run) → ONE dry-run `DELETE` (same body shape as namespaced delete:
    /// `propagationPolicy: Background`, `preconditions.uid`, `dryRun: ["All"]`)
    /// → ticket. `MutationPlan.namespace` is `""`. `execute` is unchanged.
    ///
    /// # Errors
    /// As [`Self::prepare`].
    pub async fn prepare_cluster_scoped(
        &self,
        conn: &Arc<ClusterConnection>,
        owner: ManifestOwner,
        request: &MutationPrepareRequest,
        proof: &ClusterScopeProof,
        timeout: Duration,
    ) -> Result<MutationPlan, K8xError> {
        // Pure validation first — refusals send zero requests. The namespaced
        // `request.validate()` contract (namespace required) does not apply
        // here: the scope was PROVEN by `ClusterScopeProof::verify` (D1), and
        // the request must name exactly the proven target (D2).
        if request.cluster_id.trim().is_empty() {
            return Err(K8xError::IpcValidation(
                "`clusterId` must not be empty — connect a cluster and retry".to_owned(),
            ));
        }
        if request.cluster_id.chars().count() > MAX_CLUSTER_ID_CHARS {
            return Err(K8xError::IpcValidation(format!(
                "`clusterId` is too long (max {MAX_CLUSTER_ID_CHARS} chars) — use a valid context name"
            )));
        }
        if owner.cluster_id != request.cluster_id {
            return Err(K8xError::IpcValidation(
                "`clusterId` does not match this window's cluster — reopen the dialog and retry".to_owned(),
            ));
        }
        let target = proof.target();
        if &request.target != target {
            return Err(K8xError::IpcValidation(
                "`target` does not match the verified cluster-scoped object — review again".to_owned(),
            ));
        }
        // Delete only (D8): force delete / scale / restart never reach the wire.
        if !matches!(request.action, MutationAction::Delete) {
            return Err(K8xError::IpcValidation(
                "`action` is not supported for cluster-scoped objects — only delete is offered".to_owned(),
            ));
        }
        // Captured before any await (same pattern as `prepare`).
        let epochs = self.epochs(&owner);

        // ONE capped GET of the object (its own timeout budget), narrow decode.
        let get = async {
            let bytes = fetch_capped(
                conn.client(),
                &target.collection_path(),
                CappedGet::Get(&target.name),
                None,
                MAX_MUTATION_GET_BYTES,
            )
            .await
            .map_err(|e| get_fetch_error(e, target))?;
            let obj = narrow_decode(&bytes)?;
            // Defence in depth (D6): discovery said cluster-scoped, but the
            // object itself must agree — a response carrying
            // `metadata.namespace` is refused before any dry-run or ticket.
            if response_has_namespace(&bytes)? {
                return Err(invalid_response());
            }
            Ok(obj)
        };
        let obj = tokio::time::timeout(timeout, get)
            .await
            .map_err(|_| request_timeout())??;

        // The exact request body, built once — same shape as a namespaced
        // delete (Background + uid precondition, no gracePeriodSeconds). The
        // restart timestamp argument is unused for delete.
        let reviewed = mutation_body(MutationAction::Delete, &obj, "")?;

        // ONE server-side dry-run of the exact request (its own timeout budget).
        let dry = async {
            let reply = send_mutation(
                conn.client(),
                target,
                reviewed.wire,
                &reviewed.body,
                true,
                "delete",
            )
            .await?;
            interpret_mutation(reply, "delete", target)
        };
        tokio::time::timeout(timeout, dry)
            .await
            .map_err(|_| request_timeout())??;

        let confirm_id = self.issue_ticket(&owner, conn, epochs, target, MutationAction::Delete, reviewed)?;
        Ok(MutationPlan {
            confirm_id,
            action: MutationAction::Delete,
            kind: obj.kind,
            // Frozen wire shape (D3): cluster-scoped ⇒ namespace "".
            namespace: String::new(),
            name: target.name.clone(),
            controller: None,
            current_replicas: None,
            terminating: obj.terminating,
            expires_in_secs: u32::try_from(self.limits.confirm_ttl.as_secs()).unwrap_or(u32::MAX),
        })
    }

    /// Take the ticket (window + `request.cluster_id` + connection identity
    /// must match and it must not be expired — else the SAME static
    /// `IpcValidation` "unknown or expired confirmation", zero requests) and
    /// send exactly the reviewed request without the dry-run flag.
    ///
    /// # Errors
    /// As [`Self::prepare`] (verbs `"delete"`/`"patch"`).
    pub async fn execute(
        &self,
        conn: &Arc<ClusterConnection>,
        window_label: &str,
        request: &MutationExecuteRequest,
        timeout: Duration,
    ) -> Result<MutationDone, K8xError> {
        validate_confirm_id(&request.confirm_id)?;
        // Take (consume) the ticket under the lock; refusals keep it. Every
        // attempt with a valid ticket consumes it — even a failing request
        // (design D1).
        let ticket = {
            let mut store = lock(&self.store);
            let Some(pos) = store.tickets.iter().position(|t| t.id == request.confirm_id) else {
                return Err(unknown_confirm());
            };
            let t = &store.tickets[pos];
            if t.created.elapsed() >= self.limits.confirm_ttl {
                store.tickets.remove(pos);
                return Err(unknown_confirm());
            }
            if t.window_label != window_label
                || t.cluster_id != request.cluster_id
                || !Weak::ptr_eq(&t.conn, &Arc::downgrade(conn))
            {
                return Err(unknown_confirm());
            }
            store.tickets.remove(pos)
        };
        let verb = action_verb(ticket.action);
        // The stored bytes ARE the reviewed real request (no dry-run flag):
        // execute sends exactly what was dry-run, never re-derived (T3/T4).
        let run = async {
            let reply = send_mutation(
                conn.client(),
                &ticket.target,
                ticket.wire,
                &ticket.body,
                false,
                verb,
            )
            .await?;
            interpret_mutation(reply, verb, &ticket.target)
        };
        tokio::time::timeout(timeout, run)
            .await
            .map_err(|_| request_timeout())??;
        Ok(MutationDone {
            action: ticket.action,
            namespace: ticket.target.namespace.clone().unwrap_or_default(),
            name: ticket.target.name.clone(),
        })
    }

    /// Drop one ticket (IPC re-check found the connection replaced).
    pub fn revoke(&self, confirm_id: &str) -> bool {
        let mut store = lock(&self.store);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.id != confirm_id);
        before != store.tickets.len()
    }

    /// Drop every ticket of a window and bump its epoch.
    pub fn close_window(&self, window_label: &str) -> usize {
        let mut store = lock(&self.store);
        let epoch = store.window_epochs.entry(window_label.to_owned()).or_insert(0);
        *epoch = epoch.saturating_add(1);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.window_label != window_label);
        before - store.tickets.len()
    }

    /// Drop every ticket of a cluster and bump its epoch.
    pub fn close_cluster(&self, cluster_id: &str) -> usize {
        let mut store = lock(&self.store);
        let epoch = store.cluster_epochs.entry(cluster_id.to_owned()).or_insert(0);
        *epoch = epoch.saturating_add(1);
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

    /// Store a new ticket, then evict the window's oldest over the per-window
    /// cap and the process-wide oldest over the total cap (D1). Expired
    /// tickets are pruned first so they never occupy a slot.
    fn issue_ticket(
        &self,
        owner: &ManifestOwner,
        conn: &Arc<ClusterConnection>,
        epochs: Epochs,
        target: &ResourceRef,
        action: MutationAction,
        reviewed: ReviewedRequest,
    ) -> Result<String, K8xError> {
        let mut store = lock(&self.store);
        if Self::epochs_of(&store, owner) != epochs {
            return Err(connection_changed());
        }
        let ttl = self.limits.confirm_ttl;
        store.tickets.retain(|t| t.created.elapsed() < ttl);
        store.next_id = store.next_id.saturating_add(1);
        let id = format!("{CONFIRM_ID_PREFIX}{}", store.next_id);
        store.tickets.push(Ticket {
            id: id.clone(),
            conn: Arc::downgrade(conn),
            window_label: owner.window_label.clone(),
            cluster_id: owner.cluster_id.clone(),
            target: target.clone(),
            action,
            wire: reviewed.wire,
            body: reviewed.body,
            created: Instant::now(),
        });
        // Insertion order == age order: the first match is the oldest.
        while store
            .tickets
            .iter()
            .filter(|t| t.window_label == owner.window_label)
            .count()
            > self.limits.confirms_per_window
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
        while store.tickets.len() > self.limits.confirms_total {
            store.tickets.remove(0);
        }
        Ok(id)
    }

    fn epochs(&self, owner: &ManifestOwner) -> Epochs {
        Self::epochs_of(&lock(&self.store), owner)
    }

    fn epochs_of(store: &TicketStore, owner: &ManifestOwner) -> Epochs {
        Epochs {
            window: store.window_epochs.get(&owner.window_label).copied().unwrap_or(0),
            cluster: store.cluster_epochs.get(&owner.cluster_id).copied().unwrap_or(0),
        }
    }
}

// ---------------------------------------------------------------------------
// Private helpers — ticket store, capped DELETE/PATCH/SSAR senders + readers,
// narrow decodes and static errors. Nothing here crosses IPC. The capped
// frame loop is duplicated from `manifest.rs` / `discovery.rs` on purpose
// (those modules are frozen; dedupe = follow-up, tasks.md).
// ---------------------------------------------------------------------------

/// One stored confirm ticket. `body` is the exact compact JSON of the real
/// (non-dry-run) request: it is never logged and never printed
/// (`MutationSession`'s `Debug` omits it).
struct Ticket {
    id: String,
    /// Identity of the connection the dry-run ran against (`Weak`: a ticket
    /// never keeps a replaced connection alive; while the `Weak` exists its
    /// allocation cannot be reused, so `ptr_eq` is exact).
    conn: Weak<ClusterConnection>,
    window_label: String,
    cluster_id: String,
    target: ResourceRef,
    action: MutationAction,
    wire: WireKind,
    body: Vec<u8>,
    created: Instant,
}

/// Epochs captured when a prepare starts; `issue_ticket` refuses when either
/// changed (a `close_window` / `close_cluster` ran in between).
#[derive(Clone, Copy, PartialEq, Eq)]
struct Epochs {
    window: u64,
    cluster: u64,
}

#[derive(Default)]
struct TicketStore {
    next_id: u64,
    /// Bumped by `close_window` / `close_cluster` (absent = 0).
    window_epochs: HashMap<String, u64>,
    cluster_epochs: HashMap<String, u64>,
    /// Insertion order (oldest first) — eviction scans from the front.
    tickets: Vec<Ticket>,
}

/// Recover a mutex guard even if a previous holder panicked (no `unwrap`).
fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|e| e.into_inner())
}

/// Which wire request a ticket holds (method + path shape + content type).
/// `pub(crate)` since CS-22-3: `drain.rs` sends through the same capped sender.
#[derive(Clone, Copy)]
pub(crate) enum WireKind {
    /// `DELETE <collection>/<name>`, `application/json`, DeleteOptions body.
    Delete,
    /// `PATCH <collection>/<name>/scale`, `application/merge-patch+json`.
    PatchScale,
    /// `PATCH <collection>/<name>`, `application/strategic-merge-patch+json`.
    PatchRestart,
    /// CS-22 undo: `PATCH <collection>/<name>`, `application/json-patch+json`
    /// (uid-guarded `replace /spec/template`).
    PatchJson,
    /// CS-22 cordon/uncordon: `PATCH /api/v1/nodes/<name>`,
    /// `application/merge-patch+json` (`spec.unschedulable`).
    PatchNode,
    /// CS-22-3 drain: `POST <collection>/<name>/eviction`, `application/json`
    /// (`policy/v1` Eviction body built by `drain.rs`; dry-run adds
    /// `dryRun=All` to the query via `PostParams` — the body carries
    /// `deleteOptions.dryRun` already).
    Eviction,
}

/// The exact reviewed real (non-dry-run) request: wire shape + body bytes.
/// Built once in `prepare`, dry-run with the dry-run flag added, then stored
/// verbatim in the ticket (`execute` replays it byte-for-byte).
struct ReviewedRequest {
    wire: WireKind,
    body: Vec<u8>,
}

/// The error-mapping verb of an action (delete and force delete ⇒ `delete`).
fn action_verb(action: MutationAction) -> &'static str {
    match action.kind() {
        MutationKind::Delete => "delete",
        MutationKind::Scale | MutationKind::Restart | MutationKind::Undo | MutationKind::Cordon => "patch",
    }
}

/// Build the exact real (non-dry-run) request body of an action. Delete
/// bodies are kube-core `DeleteParams` JSON (Background + uid precondition;
/// `gracePeriodSeconds: 0` only for force delete); scale/restart bodies are
/// the minimal merge patches of design D4/D5 plus `metadata.uid` from the
/// prepare GET (cs-p1-hardening B1): the API server refuses a stale uid
/// (object deleted and recreated under the same name) with 409 `Conflict` or
/// 422 `Invalid` for both restart and scale (both observed on kind v1.33;
/// spec-owner rulings, design D-B1 amendments 1–3). The uid is untrusted
/// cluster text placed via `json!` — never concatenated.
fn mutation_body(
    action: MutationAction,
    obj: &NarrowObject,
    stamp: &str,
) -> Result<ReviewedRequest, K8xError> {
    match action {
        MutationAction::Delete | MutationAction::ForceDelete => {
            let params = DeleteParams {
                dry_run: false,
                grace_period_seconds: matches!(action, MutationAction::ForceDelete).then_some(0),
                propagation_policy: Some(PropagationPolicy::Background),
                preconditions: Some(Preconditions {
                    resource_version: None,
                    uid: Some(obj.uid.clone()),
                }),
            };
            let bytes = serde_json::to_vec(&params).map_err(|_| invalid_response())?;
            Ok(ReviewedRequest {
                wire: WireKind::Delete,
                body: bytes,
            })
        }
        MutationAction::Scale { replicas } => {
            let bytes = serde_json::to_vec(&json!({
                "metadata": { "uid": obj.uid },
                "spec": { "replicas": replicas }
            }))
            .map_err(|_| invalid_response())?;
            Ok(ReviewedRequest {
                wire: WireKind::PatchScale,
                body: bytes,
            })
        }
        MutationAction::Restart => {
            let bytes = serde_json::to_vec(&json!({
                "metadata": { "uid": obj.uid },
                "spec": { "template": { "metadata": { "annotations": {
                    RESTARTED_AT_ANNOTATION: stamp
                } } } }
            }))
            .map_err(|_| invalid_response())?;
            Ok(ReviewedRequest {
                wire: WireKind::PatchRestart,
                body: bytes,
            })
        }
        MutationAction::Cordon | MutationAction::Uncordon => {
            let bytes = serde_json::to_vec(&json!({
                "metadata": { "uid": obj.uid },
                "spec": { "unschedulable": matches!(action, MutationAction::Cordon) }
            }))
            .map_err(|_| invalid_response())?;
            Ok(ReviewedRequest {
                wire: WireKind::PatchNode,
                body: bytes,
            })
        }
        // Undo is built by `undo_reviewed` (it needs the owned history LIST);
        // `prepare` never routes it here. Defensive static refusal only.
        MutationAction::Undo { .. } => Err(K8xError::IpcValidation(
            "undo is prepared through the rollout history path — review again".to_owned(),
        )),
    }
}

/// CS-22 D3: resolve `revision` from the workload's owned history LIST, strip
/// controller-managed fields, refuse poisoned / oversized / current templates,
/// and build the uid-guarded JSON-patch `replace /spec/template` body. No
/// dry-run here (`prepare` does it). Every refusal is a static `IpcValidation`
/// naming `revision` — nothing sent, nothing echoed.
async fn undo_reviewed(
    client: &kube::Client,
    target: &ResourceRef,
    get_bytes: &[u8],
    uid: &str,
    revision: u64,
) -> Result<ReviewedRequest, K8xError> {
    // `validate` already proved the target is a rollout kind; unreachable for a
    // validated request, but never unwrap.
    let Some(kind) = crate::rollout::rollout_kind(target) else {
        return Err(K8xError::IpcValidation(
            "this action is not supported for the target resource — undo needs apps/v1 \
             deployments/statefulsets/daemonsets"
                .to_owned(),
        ));
    };
    let list = crate::rollout::fetch_history_list(client, target, kind).await?;

    // Find the revision owned by THIS workload (ownerReferences uid, never just
    // the selector — D3 / T5).
    let mut template: Option<Value> = None;
    for item in &list.items {
        if !item.metadata.owner_references.iter().any(|o| o.uid == uid) {
            continue;
        }
        let rev = match kind {
            crate::rollout::RolloutKind::Deployment => item
                .metadata
                .annotations
                .deployment_revision
                .as_deref()
                .and_then(|s| s.parse::<u64>().ok()),
            crate::rollout::RolloutKind::StatefulSet | crate::rollout::RolloutKind::DaemonSet => {
                item.revision
            }
        };
        if rev != Some(revision) {
            continue;
        }
        template = match kind {
            crate::rollout::RolloutKind::Deployment => {
                item.spec.get("template").filter(|t| t.is_object()).cloned()
            }
            crate::rollout::RolloutKind::StatefulSet | crate::rollout::RolloutKind::DaemonSet => {
                controller_revision_template(item.data.as_ref())
            }
        };
        break;
    }
    let Some(mut tpl) = template else {
        return Err(revision_not_found());
    };

    // Strip controller-managed fields (D3), then refuse any remaining `$`
    // directive anywhere (T5) and an over-cap template (T5).
    strip_template(&mut tpl, kind);
    if has_dollar_key(&tpl) {
        return Err(revision_directive());
    }
    let tpl_bytes = serde_json::to_vec(&tpl).map_err(|_| invalid_response())?;
    if tpl_bytes.len() > MAX_UNDO_TEMPLATE_BYTES {
        return Err(revision_too_large());
    }
    // Equal to the current template after the same strip ⇒ nothing to roll back
    // (D3 "skipped rollback"), no dry-run.
    if let Some(mut current) = current_template(get_bytes) {
        strip_template(&mut current, kind);
        if current == tpl {
            return Err(revision_is_current());
        }
    }

    let body = serde_json::to_vec(&json!([
        { "op": "test", "path": "/metadata/uid", "value": uid },
        { "op": "replace", "path": "/spec/template", "value": tpl }
    ]))
    .map_err(|_| invalid_response())?;
    Ok(ReviewedRequest {
        wire: WireKind::PatchJson,
        body,
    })
}

/// Extract a ControllerRevision's pod template: `data` must be an object whose
/// ONLY key is `spec`, whose ONLY key is `template` (an object). Anything else
/// ⇒ `None` (refused — design D3 / T5, never echoed).
fn controller_revision_template(data: Option<&Value>) -> Option<Value> {
    let data = data?.as_object()?;
    if data.len() != 1 {
        return None;
    }
    let spec = data.get("spec")?.as_object()?;
    if spec.len() != 1 {
        return None;
    }
    let template = spec.get("template")?;
    if !template.is_object() {
        return None;
    }
    Some(template.clone())
}

/// Strip controller-managed fields from a revision template (D3): Deployment ⇒
/// remove `metadata.labels["pod-template-hash"]`; StatefulSet / DaemonSet ⇒
/// remove the top-level `$patch` directive.
fn strip_template(tpl: &mut Value, kind: crate::rollout::RolloutKind) {
    match kind {
        crate::rollout::RolloutKind::Deployment => {
            if let Some(labels) = tpl
                .get_mut("metadata")
                .and_then(|m| m.get_mut("labels"))
                .and_then(|l| l.as_object_mut())
            {
                labels.remove("pod-template-hash");
            }
        }
        crate::rollout::RolloutKind::StatefulSet | crate::rollout::RolloutKind::DaemonSet => {
            if let Some(obj) = tpl.as_object_mut() {
                obj.remove("$patch");
            }
        }
    }
}

/// Does any key anywhere in the value start with `$`? Strategic-merge
/// directives other than the stripped top-level `$patch` are refused (T5).
/// Recursion depth is bounded by serde_json's parse limit.
fn has_dollar_key(value: &Value) -> bool {
    match value {
        Value::Object(map) => map.iter().any(|(k, v)| k.starts_with('$') || has_dollar_key(v)),
        Value::Array(items) => items.iter().any(has_dollar_key),
        _ => false,
    }
}

/// Narrow decode of the prepare GET's current `spec.template` (only that field
/// is read; everything else drained). Input of the equal-to-current refusal.
fn current_template(get_bytes: &[u8]) -> Option<Value> {
    #[derive(Deserialize)]
    struct WireCurrent {
        #[serde(default)]
        spec: Option<WireCurrentSpec>,
    }
    #[derive(Deserialize)]
    struct WireCurrentSpec {
        #[serde(default)]
        template: Option<Value>,
    }
    serde_json::from_slice::<WireCurrent>(get_bytes)
        .ok()?
        .spec?
        .template
}

fn revision_not_found() -> K8xError {
    K8xError::IpcValidation(
        "`revision` was not found in the workload's owned rollout history — pick a revision from the history"
            .to_owned(),
    )
}

fn revision_directive() -> K8xError {
    K8xError::IpcValidation(
        "`revision` template contains unsupported `$` directives — only a plain pod template is accepted"
            .to_owned(),
    )
}

fn revision_too_large() -> K8xError {
    K8xError::IpcValidation(format!(
        "`revision` template is too large (max {} KiB) — pick a smaller revision",
        MAX_UNDO_TEMPLATE_BYTES / 1024
    ))
}

fn revision_is_current() -> K8xError {
    K8xError::IpcValidation(
        "`revision` already equals the current template — nothing to roll back".to_owned(),
    )
}

/// One capped mutation response (frame loop identical to `discovery::fetch_capped`).
/// `pub(crate)` since CS-22-3: `drain.rs` interprets replies with its own
/// static outcome map (the drain status map differs from `interpret_mutation`).
pub(crate) struct MutationReply {
    pub(crate) http: u16,
    pub(crate) is_error: bool,
    pub(crate) body: Vec<u8>,
    /// The body exceeded its cap (2xx: 4 MiB, 4xx/5xx: 64 KiB). Over-cap
    /// error bodies contribute nothing.
    pub(crate) over: bool,
    /// The body read failed mid-stream (reported as an unreadable response,
    /// never as "too large").
    pub(crate) failed: bool,
}

/// Build and send ONE mutation request (dry-run or real) through
/// `Client::send`, reading the body with the k8x frame-level cap (kube-client
/// never sees or logs these bodies). The request is built with
/// `kube::core::Request` — never a typed `Api::delete`/`Api::patch`, never
/// `Client::request`. `body` is the exact real request body; on a delete
/// dry-run `dryRun: ["All"]` is added to the body (kube-core puts
/// `DeleteParams` in the body, the query stays empty); on a PATCH dry-run
/// `dryRun=All` is added to the query and the body is unchanged. On an
/// Eviction (CS-22-3) the dry-run flag goes into the query via `PostParams`
/// and the caller's body already carries `deleteOptions.dryRun`.
/// `pub(crate)` since CS-22-3: `drain.rs` sends through this same capped path.
pub(crate) async fn send_mutation(
    client: &kube::Client,
    target: &ResourceRef,
    wire: WireKind,
    body: &[u8],
    dry_run: bool,
    verb: &'static str,
) -> Result<MutationReply, K8xError> {
    let build_err = |e| {
        map_kube_error(
            &kube::Error::BuildRequest(e),
            verb,
            &target.resource,
            target.namespace.as_deref(),
        )
    };
    let mut request = match wire {
        WireKind::Delete => kube::core::Request::new(target.collection_path())
            .delete(&target.name, &DeleteParams::default())
            .map_err(build_err)?,
        WireKind::PatchScale | WireKind::PatchRestart | WireKind::PatchJson | WireKind::PatchNode => {
            let mut params = PatchParams::apply(FIELD_MANAGER);
            if dry_run {
                params = params.dry_run();
            }
            // The dummy payload is replaced by the exact stored bytes below;
            // the variant only selects the content type (PatchJson overrides it
            // to `application/json-patch+json` after the request is built).
            let patch = if matches!(wire, WireKind::PatchRestart) {
                Patch::Strategic(&Value::Null)
            } else {
                Patch::Merge(&Value::Null)
            };
            if matches!(wire, WireKind::PatchScale) {
                kube::core::Request::new(target.collection_path())
                    .patch_subresource("scale", &target.name, &params, &patch)
                    .map_err(build_err)?
            } else {
                kube::core::Request::new(target.collection_path())
                    .patch(&target.name, &params, &patch)
                    .map_err(build_err)?
            }
        }
        // CS-22-3: POST eviction. No fieldManager — the frozen dry-run wire
        // query is exactly `dryRun=All` (tests/drain.rs). The dummy body is
        // replaced by the exact Eviction JSON below.
        WireKind::Eviction => {
            let params = PostParams {
                dry_run,
                field_manager: None,
            };
            kube::core::Request::new(target.collection_path())
                .create_subresource("eviction", &target.name, &params, Vec::new())
                .map_err(build_err)?
        }
    };
    // kube-core 5.0.0 gates `Patch::Json` behind the optional `json-patch`
    // feature (not enabled), so undo builds a merge request with a dummy
    // payload and overrides the content type here; the stored bytes are the
    // body (same pattern as `discovery::fetch_capped`'s accept override).
    if matches!(wire, WireKind::PatchJson) {
        request.headers_mut().insert(
            "content-type",
            "application/json-patch+json"
                .parse()
                .map_err(|_| invalid_response())?,
        );
    }
    // The exact reviewed bytes (delete dry-run: + dryRun flag in the body).
    let bytes = if dry_run && matches!(wire, WireKind::Delete) {
        let mut value: Value = serde_json::from_slice(body).map_err(|_| invalid_response())?;
        // Fail closed: a non-object body must never go out without the dry-run flag (review L1).
        let Some(obj) = value.as_object_mut() else {
            return Err(invalid_response());
        };
        obj.insert("dryRun".to_owned(), json!(["All"]));
        serde_json::to_vec(&value).map_err(|_| invalid_response())?
    } else {
        body.to_vec()
    };
    *request.body_mut() = bytes;
    // kube-core 5.0.0 seeds `form_urlencoded::Serializer` with the whole
    // `path?` target at position 0, so the first query pair gets a leading
    // `&` (`...?&dryRun=All`). The apiserver tolerates the empty pair, but
    // the frozen wire contract (design §3.1) pins the exact query — drop
    // that one artifact (same as CS-09). Validated paths contain no `?`, so
    // the first `?` is always the query delimiter.
    let uri = request.uri().to_string();
    if let Some((path, query)) = uri.split_once('?')
        && let Some(query) = query.strip_prefix('&')
    {
        let fixed = format!("{path}?{query}");
        match fixed.parse() {
            Ok(uri) => *request.uri_mut() = uri,
            Err(e) => {
                let err = kube::core::request::Error::BuildRequest(e.into());
                return Err(map_kube_error(
                    &kube::Error::BuildRequest(err),
                    verb,
                    &target.resource,
                    target.namespace.as_deref(),
                ));
            }
        }
    }
    let res = client
        .send(request.map(kube::client::Body::from))
        .await
        .map_err(|e| map_kube_error(&e, verb, &target.resource, target.namespace.as_deref()))?;
    let status = res.status();
    let is_error = status.is_client_error() || status.is_server_error();
    let http = status.as_u16();
    let mut body = res.into_body();
    let cap = if is_error {
        MAX_ERROR_BODY_BYTES
    } else {
        MAX_MUTATION_RESPONSE_BYTES
    };
    let limit = cap.saturating_add(1);
    let mut buf: Vec<u8> = Vec::new();
    let mut failed = false;
    while buf.len() < limit {
        let Some(frame) = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await else {
            break;
        };
        match frame {
            Ok(frame) => {
                if let Ok(data) = frame.into_data() {
                    let take = data.len().min(limit - buf.len());
                    buf.extend_from_slice(&data[..take]);
                }
            }
            Err(_) => {
                failed = true;
                break;
            }
        }
    }
    drop(body);
    Ok(MutationReply {
        http,
        is_error,
        over: buf.len() > cap,
        failed,
        body: buf,
    })
}

/// Narrow wire shape of an error `Status` body (≤ [`MAX_ERROR_BODY_BYTES`]).
/// Only `code`/`reason` are read; `message` is drained, never decoded into a
/// String. Unknown keys are ignored; a wrong type anywhere ⇒ undecodable ⇒
/// unused.
#[derive(Deserialize)]
struct WireStatus {
    #[serde(default)]
    code: Option<u16>,
    #[serde(default)]
    reason: Option<String>,
}

/// Classify a capped mutation reply (static outputs only — T6): 2xx ⇒ the
/// body is drained and discarded; 409 ⇒ `Conflict` + [`OBJECT_CHANGED_HINT`];
/// 422 ⇒ reason `Invalid`; anything else ⇒ `map_kube_error` with a rebuilt
/// `Status` whose `message` is always empty (the body only contributes the
/// `reason` token, and only within the cap).
fn interpret_mutation(reply: MutationReply, verb: &str, target: &ResourceRef) -> Result<(), K8xError> {
    if !reply.is_error {
        if reply.failed {
            return Err(invalid_response());
        }
        if reply.over {
            return Err(response_too_large("object", MAX_MUTATION_RESPONSE_BYTES));
        }
        // 2xx bodies are never decoded (they can hold object content).
        return Ok(());
    }
    let wire = if reply.over || reply.failed {
        None
    } else {
        serde_json::from_slice::<WireStatus>(&reply.body)
            .ok()
            .filter(|w| matches!(w.code, None | Some(0)) || w.code == Some(reply.http))
    };
    let reason = wire.and_then(|w| w.reason).unwrap_or_default();
    match reply.http {
        409 => {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Conflict,
                reason: status_reason_token(&reason)
                    .map_or_else(|| format!("http {}", reply.http), str::to_owned),
                hint: OBJECT_CHANGED_HINT.to_owned(),
            });
        }
        422 => {
            return Err(K8xError::K8s {
                code: K8sErrorCode::Unknown,
                reason: "Invalid".to_owned(),
                hint: "the API server rejected the request as invalid — review the object and retry"
                    .to_owned(),
            });
        }
        _ => {}
    }
    let status = kube::core::Status {
        status: Some(kube::core::response::StatusSummary::Failure),
        code: reply.http,
        message: String::new(),
        metadata: None,
        reason,
        details: None,
    };
    Err(map_kube_error(
        &kube::Error::Api(Box::new(status)),
        verb,
        &target.resource,
        target.namespace.as_deref(),
    ))
}

/// POST one SelfSubjectAccessReview and read `status.allowed` through a
/// capped body read (like `fetch_capped` — never `Client::request`/typed
/// `Api::create`, which are uncapped and log bodies on decode errors).
/// `None` = the review could not be evaluated (any failure) ⇒ the caller
/// fails open. The SSAR `reason`/`evaluationError` fields are drained, never
/// read into a String. The body is built with `serde_json` (never string
/// concat).
async fn ssar_allowed(
    client: &kube::Client,
    target: &ResourceRef,
    verb: &str,
    subresource: Option<&str>,
) -> Option<bool> {
    let mut attrs = serde_json::Map::new();
    attrs.insert("namespace".to_owned(), json!(target.namespace.as_deref()?));
    attrs.insert("verb".to_owned(), json!(verb));
    if !target.group.is_empty() {
        attrs.insert("group".to_owned(), json!(target.group));
    }
    attrs.insert("resource".to_owned(), json!(target.resource));
    if let Some(sub) = subresource {
        attrs.insert("subresource".to_owned(), json!(sub));
    }
    attrs.insert("name".to_owned(), json!(target.name));
    ssar_review(client, attrs).await
}

/// POST one SelfSubjectAccessReview with the given `resourceAttributes` and
/// read `status.allowed` through a capped body read. `None` = the review could
/// not be evaluated (any failure) ⇒ the caller fails open. Shared by
/// [`ssar_allowed`] (namespaced, CS-12) and [`ops_access`] (node, CS-22).
async fn ssar_review(client: &kube::Client, attrs: serde_json::Map<String, Value>) -> Option<bool> {
    let body = json!({
        "apiVersion": "authorization.k8s.io/v1",
        "kind": "SelfSubjectAccessReview",
        "spec": { "resourceAttributes": Value::Object(attrs) }
    });
    let bytes = serde_json::to_vec(&body).ok()?;
    let req = kube::core::Request::new(SSAR_PATH)
        .create(&PostParams::default(), bytes)
        .ok()?;
    let res = client.send(req.map(kube::client::Body::from)).await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let mut body = res.into_body();
    let limit = MAX_SSAR_RESPONSE_BYTES.saturating_add(1);
    let mut buf: Vec<u8> = Vec::new();
    while buf.len() < limit {
        // `None` = end of body (the server may close the connection) — keep
        // what was read, exactly like `fetch_capped`.
        let Some(frame) = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await else {
            break;
        };
        match frame {
            Ok(frame) => {
                if let Ok(data) = frame.into_data() {
                    let take = data.len().min(limit - buf.len());
                    buf.extend_from_slice(&data[..take]);
                }
            }
            Err(_) => return None,
        }
    }
    drop(body);
    if buf.len() > MAX_SSAR_RESPONSE_BYTES {
        return None;
    }
    #[derive(Deserialize)]
    struct WireSsar {
        #[serde(default)]
        status: Option<WireSsarStatus>,
    }
    #[derive(Deserialize)]
    struct WireSsarStatus {
        #[serde(default)]
        allowed: Option<bool>,
    }
    serde_json::from_slice::<WireSsar>(&buf).ok()?.status?.allowed
}

/// Cluster-scoped counterpart of [`ssar_allowed`] (CS-28 design D5): ONE
/// SelfSubjectAccessReview for `verb: delete` with group/resource/name and
/// NO `namespace` key at all (not even `""`). Same capped body read; `None` =
/// the review could not be evaluated ⇒ the caller fails open for display.
/// Kept separate from [`ssar_allowed`] on purpose: the CS-12 helper is frozen
/// and must keep refusing a missing namespace.
async fn cluster_ssar_allowed(client: &kube::Client, target: &ResourceRef) -> Option<bool> {
    let mut attrs = serde_json::Map::new();
    attrs.insert("verb".to_owned(), json!("delete"));
    if !target.group.is_empty() {
        attrs.insert("group".to_owned(), json!(target.group));
    }
    attrs.insert("resource".to_owned(), json!(target.resource));
    attrs.insert("name".to_owned(), json!(target.name));
    let body = json!({
        "apiVersion": "authorization.k8s.io/v1",
        "kind": "SelfSubjectAccessReview",
        "spec": { "resourceAttributes": Value::Object(attrs) }
    });
    let bytes = serde_json::to_vec(&body).ok()?;
    let req = kube::core::Request::new(SSAR_PATH)
        .create(&PostParams::default(), bytes)
        .ok()?;
    let res = client.send(req.map(kube::client::Body::from)).await.ok()?;
    if !res.status().is_success() {
        return None;
    }
    let mut body = res.into_body();
    let limit = MAX_SSAR_RESPONSE_BYTES.saturating_add(1);
    let mut buf: Vec<u8> = Vec::new();
    while buf.len() < limit {
        let Some(frame) = std::future::poll_fn(|cx| Pin::new(&mut body).poll_frame(cx)).await else {
            break;
        };
        match frame {
            Ok(frame) => {
                if let Ok(data) = frame.into_data() {
                    let take = data.len().min(limit - buf.len());
                    buf.extend_from_slice(&data[..take]);
                }
            }
            Err(_) => return None,
        }
    }
    drop(body);
    if buf.len() > MAX_SSAR_RESPONSE_BYTES {
        return None;
    }
    #[derive(Deserialize)]
    struct WireSsar {
        #[serde(default)]
        status: Option<WireSsarStatus>,
    }
    #[derive(Deserialize)]
    struct WireSsarStatus {
        #[serde(default)]
        allowed: Option<bool>,
    }
    serde_json::from_slice::<WireSsar>(&buf).ok()?.status?.allowed
}

/// Narrow decode of the prepare GET: ONLY `kind`,
/// `metadata.{uid, deletionTimestamp, ownerReferences[controller==true]}` and
/// `spec.{replicas, paused}` are read — everything else (Secret `data`,
/// annotations, env, …) is drained by serde, never held as a String.
/// Missing `uid` ⇒ `invalid response`.
fn narrow_decode(bytes: &[u8]) -> Result<NarrowObject, K8xError> {
    #[derive(Deserialize)]
    struct WireObject {
        #[serde(default)]
        kind: Option<String>,
        #[serde(default)]
        metadata: Option<WireMeta>,
        #[serde(default)]
        spec: Option<WireSpec>,
    }
    #[derive(Deserialize)]
    struct WireMeta {
        #[serde(default)]
        uid: Option<String>,
        #[serde(default, rename = "deletionTimestamp")]
        deletion_timestamp: Option<String>,
        #[serde(default, rename = "ownerReferences")]
        owner_references: Vec<WireOwner>,
    }
    #[derive(Deserialize)]
    struct WireOwner {
        #[serde(default)]
        kind: Option<String>,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        controller: Option<bool>,
    }
    #[derive(Deserialize)]
    struct WireSpec {
        #[serde(default)]
        replicas: Option<u32>,
        #[serde(default)]
        paused: Option<bool>,
    }
    let wire: WireObject = serde_json::from_slice(bytes).map_err(|_| invalid_response())?;
    let meta = wire.metadata.ok_or_else(invalid_response)?;
    let uid = meta.uid.filter(|u| !u.is_empty()).ok_or_else(invalid_response)?;
    let controller = meta
        .owner_references
        .iter()
        .find(|o| o.controller == Some(true))
        .and_then(|o| {
            let kind = o.kind.as_deref().unwrap_or_default();
            let name = o.name.as_deref().unwrap_or_default();
            if kind.is_empty() || name.is_empty() {
                return None;
            }
            Some(OwnerSummary {
                kind: sanitize_capped(kind, MAX_OWNER_KIND_CHARS),
                name: sanitize_capped(name, MAX_OWNER_NAME_CHARS),
            })
        });
    Ok(NarrowObject {
        kind: sanitize_capped(wire.kind.as_deref().unwrap_or_default(), MAX_OWNER_KIND_CHARS),
        uid,
        terminating: meta.deletion_timestamp.is_some(),
        controller,
        replicas: wire.spec.as_ref().and_then(|s| s.replicas),
        paused: wire.spec.as_ref().and_then(|s| s.paused).unwrap_or(false),
    })
}

/// The only object fields `prepare` ever reads (see [`narrow_decode`]).
struct NarrowObject {
    kind: String,
    uid: String,
    terminating: bool,
    controller: Option<OwnerSummary>,
    replicas: Option<u32>,
    paused: bool,
}

/// CS-28 defence in depth (D6): does the cluster-path GET response carry
/// `metadata.namespace`? Minimal decode — ONLY that one field is read,
/// everything else is drained by serde, never held as a String. A present
/// namespace (even `""`) or an undecodable body ⇒ the caller refuses before
/// any dry-run. Separate from [`narrow_decode`] on purpose: the CS-12 helper
/// is frozen and reused unchanged.
fn response_has_namespace(bytes: &[u8]) -> Result<bool, K8xError> {
    #[derive(Deserialize)]
    struct WireObject {
        #[serde(default)]
        metadata: Option<WireMeta>,
    }
    #[derive(Deserialize)]
    struct WireMeta {
        #[serde(default)]
        namespace: Option<String>,
    }
    let wire: WireObject = serde_json::from_slice(bytes).map_err(|_| invalid_response())?;
    Ok(wire.metadata.and_then(|m| m.namespace).is_some())
}

/// Map a [`fetch_capped`] failure of the prepare GET (static reasons only).
fn get_fetch_error(err: FetchError, target: &ResourceRef) -> K8xError {
    match err {
        FetchError::Kube(e) => map_kube_error(&e, "get", &target.resource, target.namespace.as_deref()),
        FetchError::TooLarge => response_too_large("object", MAX_MUTATION_GET_BYTES),
        FetchError::Read => invalid_response(),
    }
}

/// Cluster-scoped targets support no mutation action. The message names both
/// `namespace` (the missing field) and `action` (pinned by the force-delete
/// refusal test, which reaches this check with a namespace-less pod).
fn namespace_required() -> K8xError {
    K8xError::IpcValidation(
        "`namespace` is required for every mutation action — cluster-scoped objects are not supported"
            .to_owned(),
    )
}

/// ONE static message for a scope proof whose GVR is unknown to discovery or
/// served by a stale group/version (CS-28 design D1/Q6 — fail closed).
fn scope_resource_unknown() -> K8xError {
    K8xError::IpcValidation(
        "`resource` is unknown to cluster discovery or its group/version is stale — refresh discovery and retry"
            .to_owned(),
    )
}

/// The window reloaded or the cluster connection closed/was replaced while a
/// prepare was in flight — no ticket is issued (static text, no input echo).
fn connection_changed() -> K8xError {
    K8xError::IpcValidation("cluster connection changed — review again".to_owned())
}

/// ONE static message for every unknown / foreign / expired confirmation.
fn unknown_confirm() -> K8xError {
    K8xError::IpcValidation("unknown or expired confirmation — review again".to_owned())
}

/// Boundary check for the untrusted `confirmId` argument (non-blank,
/// ≤ [`MAX_CONFIRM_ID_LEN`] chars).
fn validate_confirm_id(confirm_id: &str) -> Result<(), K8xError> {
    if confirm_id.trim().is_empty() {
        return Err(K8xError::IpcValidation(
            "`confirmId` must not be empty — review the mutation first and use its confirmation".to_owned(),
        ));
    }
    if confirm_id.chars().count() > MAX_CONFIRM_ID_LEN {
        return Err(K8xError::IpcValidation(format!(
            "`confirmId` is too long (max {MAX_CONFIRM_ID_LEN} chars) — review the mutation first and use its confirmation"
        )));
    }
    Ok(())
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
