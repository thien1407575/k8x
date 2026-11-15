//! Confirmed mutations: delete / scale / rollout restart + RBAC preflight
//! (CS-12-1, Zone B).
//!
//! Frozen contract: `openspec/changes/cs-12-mutations/design.md` §3.1 —
//! pinned by `crates/k8x-kube/tests/mutation.rs`. Implementers MUST NOT
//! change signatures, constants, wire names or the request shapes below.
//!
//! Stub (`[red]`): every operation returns "not implemented"; the pure
//! helpers return a refusal. Types, constants and serde shapes are final.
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
//!   `application/merge-patch+json`, body exactly `{"spec":{"replicas":N}}`;
//! - restart: `PATCH <collection>/<name>?[dryRun=All&]fieldManager=k8x`,
//!   `application/strategic-merge-patch+json`, body exactly
//!   `{"spec":{"template":{"metadata":{"annotations":{RESTARTED_AT_ANNOTATION:
//!   "<UTC RFC 3339, seconds, Z>"}}}}}` — timestamp taken once in `prepare`;
//!   a paused Deployment is refused after the GET (no dry-run);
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

use std::time::Duration;

use k8x_core::K8xError;
use serde::{Deserialize, Serialize};

use crate::client::ClusterConnection;
use crate::manifest::{ManifestOwner, ResourceRef};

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
}

/// Action without parameters (access matrix, `supports`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum MutationKind {
    Delete,
    Scale,
    Restart,
}

impl MutationAction {
    #[must_use]
    pub fn kind(&self) -> MutationKind {
        match self {
            MutationAction::Delete | MutationAction::ForceDelete => MutationKind::Delete,
            MutationAction::Scale { .. } => MutationKind::Scale,
            MutationAction::Restart => MutationKind::Restart,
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
    /// → `target.namespace` is `Some` (cluster-scoped objects are refused for
    /// every action) → `supports(target, action.kind())` → scale `replicas`
    /// ≤ [`MAX_SCALE_REPLICAS`]; `ForceDelete` additionally requires
    /// [`supports_force_delete`] (else `IpcValidation` naming `action`).
    /// `IpcValidation` naming the field
    /// (`clusterId` | target field | `namespace` | `action` | `replicas`).
    ///
    /// # Errors
    /// [`K8xError::IpcValidation`] on the first invalid field.
    pub fn validate(&self) -> Result<(), K8xError> {
        Err(not_implemented())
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
/// Cluster-scoped targets (`namespace: None`) support nothing.
#[must_use]
pub fn supports(target: &ResourceRef, kind: MutationKind) -> bool {
    let _ = (target, kind);
    false
}

/// Is force delete (`gracePeriodSeconds: 0`) offered for `target`? Only
/// namespaced core `v1` `pods`.
#[must_use]
pub fn supports_force_delete(target: &ResourceRef) -> bool {
    let _ = target;
    false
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
    let _ = (conn, target, timeout);
    Err(not_implemented())
}

/// Single-use confirm tickets (one per successful `prepare`).
#[derive(Debug, Default)]
pub struct MutationSession {
    limits: MutationLimits,
}

impl MutationSession {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_limits(limits: MutationLimits) -> Self {
        Self { limits }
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
        conn: &std::sync::Arc<ClusterConnection>,
        owner: ManifestOwner,
        request: &MutationPrepareRequest,
        timeout: Duration,
    ) -> Result<MutationPlan, K8xError> {
        let _ = (&self.limits, conn, owner, request, timeout);
        Err(not_implemented())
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
        conn: &std::sync::Arc<ClusterConnection>,
        window_label: &str,
        request: &MutationExecuteRequest,
        timeout: Duration,
    ) -> Result<MutationDone, K8xError> {
        let _ = (conn, window_label, request, timeout);
        Err(not_implemented())
    }

    /// Drop one ticket (IPC re-check found the connection replaced).
    pub fn revoke(&self, confirm_id: &str) -> bool {
        let _ = confirm_id;
        false
    }

    /// Drop every ticket of a window and bump its epoch.
    pub fn close_window(&self, window_label: &str) -> usize {
        let _ = window_label;
        0
    }

    /// Drop every ticket of a cluster and bump its epoch.
    pub fn close_cluster(&self, cluster_id: &str) -> usize {
        let _ = cluster_id;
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

fn not_implemented() -> K8xError {
    K8xError::IpcValidation("not implemented (CS-12-1 stub)".to_owned())
}
