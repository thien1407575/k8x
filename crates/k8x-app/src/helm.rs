//! Helm releases IPC (CS-33 slice 33-2b, Zone B). Glue only: the process
//! contract, argv, env scrub, decode and masking live in `k8x_helm` (tested
//! there — this crate has no tests). Design:
//! openspec/changes/cs-33-helm-topology/design.md §1.
//!
//! Rules:
//! - validate FIRST, then `resolve_cluster(` BEFORE any connection / session
//!   lookup (CS-23 F1: the window binding is the authority, the client id is
//!   only a claim); helm gets `--kube-context=<resolved cluster id>`;
//! - clone the `Arc<ClusterConnection>`, release the lock before any await;
//! - helm runs through `spawn_blocking` (`run_capped`: no shell, scrubbed
//!   env, absolute program path, empty per-user cwd, caps, timeouts);
//! - reads take a READ slot (`AppState::helm_read_slots`, ≤ 4 app-wide,
//!   ≤ 2 per window; full ⇒ `Unavailable{busy}` at once, no queueing) that is
//!   independent of the mutation slots (G2-33-2b MED-1);
//! - every `KUBECONFIG` entry handed to helm must be absolute (fail closed:
//!   helm runs in its own cwd, a relative entry would resolve there);
//! - reads poll a per-flight cancel flag that window reload/destroy and
//!   cluster teardown set; mutations are NEVER cancelled (design-review A4):
//!   the slot guard is held until helm exits and a late result is discarded;
//! - every read returns `{state:"available",…} | {state:"unavailable",
//!   reason, hint}` — a helm failure is data, never an `Err`;
//! - NOT reachable from agents (every helm command is `agentAllowed: false`);
//! - tracing: ids, counts and outcome tokens only — never values, manifests,
//!   argv values, env, stdout or stderr.
//!
//! Lifecycle hooks [`stop_window_helm_tickets`] / [`stop_cluster_helm_tickets`]
//! drop tickets and cancel in-flight reads; call sites live in `lifecycle.rs`.

use std::ffi::OsString;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, Weak};

use k8x_core::K8xError;
use k8x_core::echo::not_connected_message;
use k8x_core::risk::Risk;
use k8x_helm::{
    HELM_KUBECONFIG_RELATIVE_HINT, HelmError, HelmGateError, HelmOp, HelmOwner, HelmPlan, RunLimits,
    build_argv, cached_program, classify_failure, hint, locate_helm, mask_manifest, mask_values,
    parse_history, parse_list, parse_version, pin_default_kubeconfig, run_capped, run_capped_mutation,
    scrub_env,
};
use k8x_kube::client::ClusterConnection;
use k8x_kube::kubeconfig::overlay::default_kubeconfig_path;
use serde::{Deserialize, Serialize};
use tauri::Manager as _;

use crate::ipc_error::IpcError;
use crate::state::AppState;

pub use k8x_helm::{
    HelmAction, HelmUnavailableReason, ImpactSummary, MaskedManifest, ReleaseRef, ReleaseSummary,
    RevisionRow, ValuesDetail,
};

/// Longest accepted cluster id (kubeconfig context name).
const MAX_CLUSTER_ID_LEN: usize = 253;
/// Longest accepted confirm id (`h-<n>` is far shorter).
const MAX_CONFIRM_ID_LEN: usize = 64;
/// Longest accepted typed release name (Helm names are ≤ 53).
const MAX_TYPED_NAME_LEN: usize = 253;
/// Placeholder context used only to run `build_argv`'s field validation
/// before the window's cluster is resolved; never reaches a process.
const VALIDATION_CONTEXT: &str = "k8x-validate";
/// Sub-directory of the app cache dir used as helm's (empty) cwd.
const HELM_CWD_DIR: &str = "helm-cwd";

// ---------------------------------------------------------------------------
// Wire types
// ---------------------------------------------------------------------------

/// `helm_releases_list` result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HelmReleasesResult {
    Available {
        releases: Vec<ReleaseSummary>,
    },
    Unavailable {
        reason: HelmUnavailableReason,
        hint: String,
    },
}

/// `helm_release_history` result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HelmHistoryResult {
    Available {
        revisions: Vec<RevisionRow>,
    },
    Unavailable {
        reason: HelmUnavailableReason,
        hint: String,
    },
}

/// `helm_release_values` result. `values` is COMPACT JSON (the UI pretty-prints) of the
/// MASKED document ([`ValuesDetail::Structure`]: every string / number leaf
/// is `<masked>`; keys and shape stay).
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HelmValuesResult {
    Available {
        detail: ValuesDetail,
        values: String,
    },
    Unavailable {
        reason: HelmUnavailableReason,
        hint: String,
    },
}

impl std::fmt::Debug for HelmValuesResult {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::Available { detail, values } => f
                .debug_struct("Available")
                .field("detail", detail)
                .field("values_bytes", &values.len())
                .finish(),
            Self::Unavailable { reason, .. } => {
                f.debug_struct("Unavailable").field("reason", reason).finish()
            }
        }
    }
}

/// `helm_release_manifest` result (masked: Secrets, Lists and unparsable
/// documents never cross the boundary as source text).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HelmManifestResult {
    Available {
        manifest: MaskedManifest,
    },
    Unavailable {
        reason: HelmUnavailableReason,
        hint: String,
    },
}

/// Which mutation to prepare (webview input).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HelmMutationAction {
    Rollback,
    Uninstall,
}

/// `helm_mutation_prepare` request. Untrusted (IPC).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct HelmMutationRequest {
    pub action: HelmMutationAction,
    pub release: ReleaseRef,
    /// Rollback: the target revision (required, ≥ 1). Uninstall: must be absent.
    #[serde(default)]
    pub revision: Option<u32>,
}

impl HelmMutationRequest {
    /// Release name / namespace per Helm's rules; rollback needs a revision
    /// ≥ 1, uninstall takes none. Static messages, never the value.
    ///
    /// # Errors
    /// `IpcValidation` naming `release` / `namespace` / `revision`.
    pub fn validate(&self) -> Result<(), K8xError> {
        self.release.validate()?;
        match (self.action, self.revision) {
            (HelmMutationAction::Rollback, Some(r)) if r >= 1 => Ok(()),
            (HelmMutationAction::Rollback, _) => Err(K8xError::IpcValidation(
                "invalid revision: a rollback needs a revision of at least 1".to_owned(),
            )),
            (HelmMutationAction::Uninstall, None) => Ok(()),
            (HelmMutationAction::Uninstall, Some(_)) => Err(K8xError::IpcValidation(
                "invalid revision: an uninstall takes no revision".to_owned(),
            )),
        }
    }
}

/// Risk of a helm mutation as shown to the user (mirror of
/// `k8x_core::risk::Risk`, which has no `specta::Type`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "kebab-case")]
pub enum HelmRisk {
    ReadOnly,
    Mutating,
    Destructive,
}

impl From<Risk> for HelmRisk {
    fn from(risk: Risk) -> Self {
        match risk {
            Risk::ReadOnly => Self::ReadOnly,
            Risk::Mutating => Self::Mutating,
            Risk::Destructive => Self::Destructive,
        }
    }
}

/// Wire DTO of [`HelmPlan`] (what the confirm dialog shows).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct HelmPlanView {
    pub confirm_id: String,
    pub action: HelmAction,
    pub release: ReleaseRef,
    /// The window's pinned kube context (shown in every dialog).
    pub context: String,
    pub risk: HelmRisk,
    pub to_revision: Option<u32>,
    /// From helm history: hostile text, sanitized upstream, render as text.
    pub to_chart: Option<String>,
    pub to_status: Option<String>,
    pub typed_name_required: bool,
    pub summary: ImpactSummary,
}

impl From<HelmPlan> for HelmPlanView {
    fn from(plan: HelmPlan) -> Self {
        Self {
            confirm_id: plan.confirm_id,
            action: plan.action,
            release: plan.release,
            context: plan.context,
            risk: plan.risk.into(),
            to_revision: plan.to_revision,
            to_chart: plan.to_chart,
            to_status: plan.to_status,
            typed_name_required: plan.typed_name_required,
            summary: plan.summary,
        }
    }
}

/// `helm_mutation_prepare` result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HelmPrepareResult {
    Ready {
        plan: HelmPlanView,
    },
    Unavailable {
        reason: HelmUnavailableReason,
        hint: String,
    },
}

/// `helm_mutation_execute` result. `Busy`: every helm slot is taken — the
/// ticket was NOT consumed, retry later.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase", tag = "state")]
pub enum HelmExecuteResult {
    Succeeded,
    Failed {
        reason: HelmUnavailableReason,
        hint: String,
    },
    Busy {
        hint: String,
    },
}

/// Static hint of [`HelmExecuteResult::Busy`].
pub const HELM_BUSY_HINT: &str =
    "Another Helm operation is running; wait for it to finish, then confirm again.";

macro_rules! unavailable_ctor {
    ($($ty:ident),*) => {$(
        impl $ty {
            /// `{state:"unavailable", reason, hint}` with the static hint.
            #[must_use]
            pub fn unavailable(reason: HelmUnavailableReason) -> Self {
                Self::Unavailable { reason, hint: hint(reason).to_owned() }
            }
        }
    )*};
}
unavailable_ctor!(
    HelmReleasesResult,
    HelmHistoryResult,
    HelmValuesResult,
    HelmManifestResult,
    HelmPrepareResult
);

// ---------------------------------------------------------------------------
// Boundary validation (pure; pinned by crates/k8x-core/tests/wire_helm.rs)
// ---------------------------------------------------------------------------

fn invalid(message: &str) -> IpcError {
    IpcError::Invalid {
        message: message.to_owned(),
    }
}

/// `clusterId`: non-blank, ≤ 253 chars. Static messages.
///
/// # Errors
/// [`IpcError::Invalid`] naming `clusterId`.
pub fn validate_cluster_id(cluster_id: &str) -> Result<(), IpcError> {
    if cluster_id.trim().is_empty() {
        return Err(invalid(
            "`clusterId` must not be empty — connect to a cluster first",
        ));
    }
    if cluster_id.chars().count() > MAX_CLUSTER_ID_LEN {
        return Err(invalid("`clusterId` is too long (max 253 chars)"));
    }
    Ok(())
}

/// Field validation of a read op (namespace / release / revision) via
/// `build_argv` with a placeholder context — no process is involved.
fn validate_op(op: &HelmOp) -> Result<(), IpcError> {
    build_argv(op, VALIDATION_CONTEXT)
        .map(drop)
        .map_err(IpcError::from)
}

/// `helm_releases_list` arguments.
///
/// # Errors
/// [`IpcError::Invalid`] naming `clusterId` / `namespace`.
pub fn validate_list_args(cluster_id: &str, namespace: Option<&str>) -> Result<(), IpcError> {
    validate_cluster_id(cluster_id)?;
    validate_op(&HelmOp::List {
        namespace: namespace.map(str::to_owned),
    })
}

/// Arguments of the per-release reads (`revision: None` = latest).
///
/// # Errors
/// [`IpcError::Invalid`] naming `clusterId` / `namespace` / `release` /
/// `revision` (0 is invalid).
pub fn validate_release_args(
    cluster_id: &str,
    release: &ReleaseRef,
    revision: Option<u32>,
) -> Result<(), IpcError> {
    validate_cluster_id(cluster_id)?;
    validate_op(&HelmOp::GetManifest {
        release: release.clone(),
        revision,
    })
}

/// `helm_mutation_prepare` arguments.
///
/// # Errors
/// [`IpcError::Invalid`] naming the field.
pub fn validate_prepare_args(cluster_id: &str, request: &HelmMutationRequest) -> Result<(), IpcError> {
    validate_cluster_id(cluster_id)?;
    request.validate().map_err(IpcError::from)
}

/// `helm_mutation_execute` arguments: `confirmId` non-blank ≤ 64,
/// `typedName` ≤ 253 when present (exactness is the session's check).
///
/// # Errors
/// [`IpcError::Invalid`] naming `clusterId` / `confirmId` / `typedName`.
pub fn validate_execute_args(
    cluster_id: &str,
    confirm_id: &str,
    typed_name: Option<&str>,
) -> Result<(), IpcError> {
    validate_cluster_id(cluster_id)?;
    if confirm_id.trim().is_empty() {
        return Err(invalid("`confirmId` must not be empty — review the change again"));
    }
    if confirm_id.chars().count() > MAX_CONFIRM_ID_LEN {
        return Err(invalid("`confirmId` is too long (max 64 chars)"));
    }
    if typed_name.is_some_and(|t| t.chars().count() > MAX_TYPED_NAME_LEN) {
        return Err(invalid("`typedName` is too long (max 253 chars)"));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Releases in one namespace (`None` ⇒ all namespaces), every status.
///
/// # Errors
/// [`IpcError::Invalid`] (validation), [`IpcError::NotFound`] (cluster not
/// connected). A helm failure is `Ok(Unavailable)`.
#[tauri::command]
#[specta::specta]
pub async fn helm_releases_list(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    namespace: Option<String>,
) -> Result<HelmReleasesResult, IpcError> {
    validate_list_args(&cluster_id, namespace.as_deref())?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let _conn = connected(&state, &cluster_id).await?;
    let op = HelmOp::List { namespace };
    let out = match read_op(&window, &state, &cluster_id, &op).await? {
        Ok(stdout) => match parse_list(&stdout) {
            Ok(releases) => HelmReleasesResult::Available { releases },
            Err(reason) => HelmReleasesResult::unavailable(reason),
        },
        Err(reason) => HelmReleasesResult::unavailable(reason),
    };
    log_read(&cluster_id, &window, "list", &out_reason_releases(&out));
    Ok(out)
}

/// Revision history of one release (≤ 256 rows).
///
/// # Errors
/// As [`helm_releases_list`].
#[tauri::command]
#[specta::specta]
pub async fn helm_release_history(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    release: ReleaseRef,
) -> Result<HelmHistoryResult, IpcError> {
    validate_release_args(&cluster_id, &release, None)?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let _conn = connected(&state, &cluster_id).await?;
    let op = HelmOp::History(release);
    let out = match read_op(&window, &state, &cluster_id, &op).await? {
        Ok(stdout) => match parse_history(&stdout) {
            Ok(revisions) => HelmHistoryResult::Available { revisions },
            Err(reason) => HelmHistoryResult::unavailable(reason),
        },
        Err(reason) => HelmHistoryResult::unavailable(reason),
    };
    let reason = match &out {
        HelmHistoryResult::Available { .. } => None,
        HelmHistoryResult::Unavailable { reason, .. } => Some(*reason),
    };
    log_read(&cluster_id, &window, "history", &reason);
    Ok(out)
}

/// Values of a release, ALWAYS masked ([`ValuesDetail::Structure`] — there
/// is no raw mode). `all` = computed values (`--all`).
///
/// # Errors
/// As [`helm_releases_list`].
#[tauri::command]
#[specta::specta]
pub async fn helm_release_values(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    release: ReleaseRef,
    revision: Option<u32>,
    all: bool,
    detail: ValuesDetail,
) -> Result<HelmValuesResult, IpcError> {
    validate_release_args(&cluster_id, &release, revision)?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let _conn = connected(&state, &cluster_id).await?;
    let op = HelmOp::GetValues {
        release,
        revision,
        all,
    };
    let out = match read_op(&window, &state, &cluster_id, &op).await? {
        Ok(stdout) => masked_values(&stdout, detail),
        Err(reason) => HelmValuesResult::unavailable(reason),
    };
    let reason = match &out {
        HelmValuesResult::Available { .. } => None,
        HelmValuesResult::Unavailable { reason, .. } => Some(*reason),
    };
    log_read(&cluster_id, &window, "values", &reason);
    Ok(out)
}

/// Rendered manifest of a release, masked (Secrets masked; `List`s and
/// unparsable documents replaced by a placeholder — fail closed).
///
/// # Errors
/// As [`helm_releases_list`].
#[tauri::command]
#[specta::specta]
pub async fn helm_release_manifest(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    release: ReleaseRef,
    revision: Option<u32>,
) -> Result<HelmManifestResult, IpcError> {
    validate_release_args(&cluster_id, &release, revision)?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    let _conn = connected(&state, &cluster_id).await?;
    let op = HelmOp::GetManifest { release, revision };
    let out = match read_op(&window, &state, &cluster_id, &op).await? {
        Ok(stdout) => masked_manifest(&stdout),
        Err(reason) => HelmManifestResult::unavailable(reason),
    };
    let reason = match &out {
        HelmManifestResult::Available { .. } => None,
        HelmManifestResult::Unavailable { reason, .. } => Some(*reason),
    };
    log_read(&cluster_id, &window, "manifest", &reason);
    Ok(out)
}

/// Plan a rollback / uninstall: reads history + the relevant manifest, then
/// issues ONE single-use ticket bound to {window, cluster, connection}.
///
/// # Errors
/// [`IpcError::Invalid`] (validation, revision not in the history, the
/// connection changed meanwhile), [`IpcError::NotFound`] (not connected).
#[tauri::command]
#[specta::specta]
pub async fn helm_mutation_prepare(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    request: HelmMutationRequest,
) -> Result<HelmPrepareResult, IpcError> {
    validate_prepare_args(&cluster_id, &request)?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let window_label = window.label().to_owned();
    // Snapshot BEFORE the first helm read: a reload (`close_window`) while the
    // reads run bumps it, and the ticket issued below is then revoked (H4-3).
    let epoch0 = state.helm.epoch(&window_label);

    let history_op = HelmOp::History(request.release.clone());
    let history = match read_op(&window, &state, &cluster_id, &history_op).await? {
        Ok(stdout) => match parse_history(&stdout) {
            Ok(rows) => rows,
            Err(reason) => return Ok(HelmPrepareResult::unavailable(reason)),
        },
        Err(reason) => return Ok(HelmPrepareResult::unavailable(reason)),
    };
    let manifest_op = HelmOp::GetManifest {
        release: request.release.clone(),
        revision: match request.action {
            HelmMutationAction::Rollback => request.revision,
            HelmMutationAction::Uninstall => None,
        },
    };
    let manifest_text = match read_op(&window, &state, &cluster_id, &manifest_op).await? {
        Ok(stdout) => match String::from_utf8(stdout) {
            Ok(text) => text,
            Err(_) => {
                return Ok(HelmPrepareResult::unavailable(
                    HelmUnavailableReason::InvalidOutput,
                ));
            }
        },
        Err(reason) => return Ok(HelmPrepareResult::unavailable(reason)),
    };

    // Defence in depth: the cluster may have been disconnected / replaced or
    // the window rebound while helm ran — never issue a ticket then.
    let still_current = state
        .connections
        .lock()
        .await
        .get(&cluster_id)
        .is_some_and(|current| Arc::ptr_eq(current, &conn))
        && crate::window::window_is_bound(&state, &window_label, &cluster_id);
    if !still_current {
        return Err(invalid("cluster connection changed — review again"));
    }

    let owner = HelmOwner {
        window_label: window_label.clone(),
        cluster_id: cluster_id.clone(),
    };
    let id = conn_id(&conn);
    let plan = match (request.action, request.revision) {
        (HelmMutationAction::Rollback, Some(revision)) => {
            state
                .helm
                .prepare_rollback(&owner, id, &request.release, revision, &history, &manifest_text)
        }
        (HelmMutationAction::Rollback, None) => Err(K8xError::IpcValidation(
            "invalid revision: a rollback needs a revision of at least 1".to_owned(),
        )),
        (HelmMutationAction::Uninstall, _) => {
            state
                .helm
                .prepare_uninstall(&owner, id, &request.release, &manifest_text)
        }
    }
    .map_err(IpcError::from)?;
    if state.helm.epoch(&window_label) != epoch0 {
        state.helm.revoke(&owner, id, &plan.confirm_id);
        return Err(invalid("window reloaded — review again"));
    }
    tracing::debug!(
        cluster = %cluster_id,
        window = %window_label,
        action = ?plan.action,
        uninspected = plan.summary.uninspected,
        tickets = state.helm.len(),
        "helm mutation prepared"
    );
    Ok(HelmPrepareResult::Ready { plan: plan.into() })
}

/// Run exactly what a helm ticket holds (consumes it). Busy slots reject
/// BEFORE the ticket is touched. The run is never cancelled (A4).
///
/// # Errors
/// [`IpcError::Invalid`] (validation, unknown / expired / foreign ticket,
/// typed name mismatch), [`IpcError::NotFound`] (not connected).
#[tauri::command]
#[specta::specta]
pub async fn helm_mutation_execute(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    cluster_id: String,
    confirm_id: String,
    typed_name: Option<String>,
) -> Result<HelmExecuteResult, IpcError> {
    validate_execute_args(&cluster_id, &confirm_id, typed_name.as_deref())?;

    let cluster_id = crate::window::resolve_cluster(&state, &window, &cluster_id)?;
    crate::safe_cluster::require_writable(&state, &cluster_id)?;
    let conn = connected(&state, &cluster_id).await?;
    let window_label = window.label().to_owned();
    let owner = HelmOwner {
        window_label: window_label.clone(),
        cluster_id: cluster_id.clone(),
    };
    let id = conn_id(&conn);
    // Everything that can fail without touching the cluster or spawning a
    // process is checked BEFORE the ticket is consumed (H4-4); the failure
    // leaves the ticket in place. The `helm version` probe stays in `run_helm`
    // under the mutation slot.
    let preflight_cwd = helm_cwd(&window);
    let preflight = tauri::async_runtime::spawn_blocking(move || helm_preflight(preflight_cwd))
        .await
        .unwrap_or_else(|_| {
            Err((
                HelmUnavailableReason::Failed,
                hint(HelmUnavailableReason::Failed).to_owned(),
            ))
        });
    if let Err((reason, hint)) = preflight {
        return Ok(HelmExecuteResult::Failed { reason, hint });
    }
    let (command, slot) =
        match state
            .helm
            .consume(&owner, id, &confirm_id, typed_name.as_deref(), &state.helm_slots)
        {
            Ok(pair) => pair,
            Err(HelmGateError::Busy) => {
                return Ok(HelmExecuteResult::Busy {
                    hint: HELM_BUSY_HINT.to_owned(),
                });
            }
            Err(HelmGateError::UnknownTicket) => {
                return Err(invalid(
                    "unknown or expired helm ticket — review the change again",
                ));
            }
            Err(HelmGateError::TypedName) => {
                return Err(invalid("`typedName` must match the release name exactly"));
            }
        };
    let args = build_argv(&command.op, &command.context).map_err(IpcError::from)?;
    let cwd = helm_cwd(&window);
    let outcome = tauri::async_runtime::spawn_blocking(move || {
        // Never set: a mutation is not cancelled on window close (A4).
        let never = AtomicBool::new(false);
        let result = run_helm(&args, cwd, true, &never);
        // The slot is held until helm has exited.
        drop(slot);
        result
    })
    .await
    .unwrap_or(Err(HelmUnavailableReason::Failed));
    let out = match outcome {
        Ok(_) => HelmExecuteResult::Succeeded,
        Err(reason) => HelmExecuteResult::Failed {
            reason,
            hint: hint(reason).to_owned(),
        },
    };
    tracing::debug!(
        cluster = %cluster_id,
        window = %window_label,
        succeeded = matches!(out, HelmExecuteResult::Succeeded),
        "helm mutation executed"
    );
    Ok(out)
}

// ---------------------------------------------------------------------------
// Lifecycle hooks
// ---------------------------------------------------------------------------

/// Drop every helm ticket of a reloaded/destroyed window and cancel its
/// in-flight reads (mutations keep running, A4).
pub async fn stop_window_helm_tickets(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<AppState>();
    let closed = state.helm.close_window(label);
    let cancelled = state.helm_reads.cancel_window(label);
    if closed > 0 || cancelled > 0 {
        tracing::debug!(
            window = label,
            tickets = closed,
            reads = cancelled,
            "dropped window helm tickets"
        );
    }
}

/// Drop every helm ticket of a disconnected/replaced cluster and cancel its
/// in-flight reads.
pub async fn stop_cluster_helm_tickets(state: &AppState, cluster_id: &str) {
    let closed = state.helm.close_cluster(cluster_id);
    let cancelled = state.helm_reads.cancel_cluster(cluster_id);
    if closed > 0 || cancelled > 0 {
        tracing::debug!(
            cluster = cluster_id,
            tickets = closed,
            reads = cancelled,
            "dropped cluster helm tickets"
        );
    }
}

// ---------------------------------------------------------------------------
// In-flight read registry (cancel flags)
// ---------------------------------------------------------------------------

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

struct ReadFlight {
    id: u64,
    window_label: String,
    cluster_id: String,
    cancel: Arc<AtomicBool>,
}

/// In-flight helm reads, each with a cancel flag `run_capped` polls. Window
/// reload/destroy and cluster teardown set the flags. Manual `Debug`: count.
#[derive(Default)]
pub struct HelmReads {
    flights: Mutex<Vec<ReadFlight>>,
    next: AtomicU64,
}

impl std::fmt::Debug for HelmReads {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("HelmReads")
            .field("in_flight", &lock(&self.flights).len())
            .finish()
    }
}

impl HelmReads {
    /// Register a read; the guard unregisters it on drop.
    fn begin(self: &Arc<Self>, window_label: &str, cluster_id: &str) -> ReadGuard {
        let id = self.next.fetch_add(1, Ordering::Relaxed);
        let cancel = Arc::new(AtomicBool::new(false));
        lock(&self.flights).push(ReadFlight {
            id,
            window_label: window_label.to_owned(),
            cluster_id: cluster_id.to_owned(),
            cancel: Arc::clone(&cancel),
        });
        ReadGuard {
            reads: Arc::clone(self),
            id,
            cancel,
        }
    }

    fn cancel_where(&self, matches: impl Fn(&ReadFlight) -> bool) -> usize {
        let flights = lock(&self.flights);
        let mut n = 0;
        for flight in flights.iter().filter(|f| matches(f)) {
            flight.cancel.store(true, Ordering::SeqCst);
            n += 1;
        }
        n
    }

    /// Cancel every in-flight read of a window; returns how many.
    pub fn cancel_window(&self, window_label: &str) -> usize {
        self.cancel_where(|f| f.window_label == window_label)
    }

    /// Cancel every in-flight read of a cluster; returns how many.
    pub fn cancel_cluster(&self, cluster_id: &str) -> usize {
        self.cancel_where(|f| f.cluster_id == cluster_id)
    }
}

/// Owned registration of one read; unregisters on drop.
struct ReadGuard {
    reads: Arc<HelmReads>,
    id: u64,
    cancel: Arc<AtomicBool>,
}

impl Drop for ReadGuard {
    fn drop(&mut self) {
        lock(&self.reads.flights).retain(|f| f.id != self.id);
    }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/// Run a read op off the async worker. Outer `Err` = argv validation (an
/// IPC error); inner `Err` = helm unavailable (data).
async fn read_op(
    window: &tauri::WebviewWindow,
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
    op: &HelmOp,
) -> Result<Result<Vec<u8>, HelmUnavailableReason>, IpcError> {
    let args = build_argv(op, cluster_id).map_err(IpcError::from)?;
    let cwd = helm_cwd(window);
    // Read gate BEFORE anything spawns; full ⇒ busy now (no queueing).
    let Some(slot) = state.helm_read_slots.try_acquire(window.label()) else {
        return Ok(Err(HelmUnavailableReason::Busy));
    };
    let flight = state.helm_reads.begin(window.label(), cluster_id);
    // The window may have been closed / rebound after `resolve_cluster(`
    // (its teardown hook would then have missed this flight): never spawn.
    if !crate::window::window_is_bound(state, window.label(), cluster_id) {
        return Ok(Err(HelmUnavailableReason::Cancelled));
    }
    let joined = tauri::async_runtime::spawn_blocking(move || {
        let result = run_helm(&args, cwd, false, &flight.cancel);
        drop(flight);
        drop(slot);
        result
    })
    .await;
    Ok(joined.unwrap_or(Err(HelmUnavailableReason::Failed)))
}

/// The app cache dir's `helm-cwd` (created inside the blocking task).
fn helm_cwd(window: &tauri::WebviewWindow) -> Option<PathBuf> {
    window
        .path()
        .app_cache_dir()
        .ok()
        .map(|dir| dir.join(HELM_CWD_DIR))
}

fn map_run_error(err: HelmError) -> HelmUnavailableReason {
    match err {
        HelmError::Spawn => HelmUnavailableReason::NotInstalled,
        HelmError::Timeout => HelmUnavailableReason::Timeout,
        HelmError::TooLarge => HelmUnavailableReason::TooLarge,
        HelmError::Cancelled => HelmUnavailableReason::Cancelled,
        HelmError::Io => HelmUnavailableReason::Failed,
    }
}

/// Located + version-checked helm binary (positive result cached; a missing
/// or unsupported helm is re-checked on the next call).
fn helm_program(
    env: &[(OsString, OsString)],
    cwd: &std::path::Path,
    cancel: &AtomicBool,
) -> Result<PathBuf, HelmUnavailableReason> {
    static PROGRAM: Mutex<Option<PathBuf>> = Mutex::new(None);
    // A cache hit is re-checked (H4-8): a removed binary (no longer a file)
    // drops the entry and is re-located and re-version-checked below. In-place
    // replacement is not detected (local-only threat, accepted).
    if let Some(found) = cached_program(&mut lock(&PROGRAM), std::path::Path::is_file) {
        return Ok(found);
    }
    let program = locate_program().ok_or(HelmUnavailableReason::NotInstalled)?;
    let args = build_argv(&HelmOp::Version, VALIDATION_CONTEXT).map_err(|_| HelmUnavailableReason::Failed)?;
    let raw = run_capped(&program, &args, env, &RunLimits::read(cwd.to_path_buf()), cancel)
        .map_err(map_run_error)?;
    if !raw.exit_ok {
        return Err(HelmUnavailableReason::UnsupportedVersion);
    }
    let version = std::str::from_utf8(&raw.stdout).ok().and_then(parse_version);
    if version.is_none() {
        return Err(HelmUnavailableReason::UnsupportedVersion);
    }
    *lock(&PROGRAM) = Some(program.clone());
    Ok(program)
}

/// The helm binary on `PATH` (no process is spawned).
fn locate_program() -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH").unwrap_or_default();
    locate_helm(&path_var, std::path::Path::is_file)
}

/// The helm child's cwd (created) and scrubbed env, with the default
/// kubeconfig pinned (H4-10): helm (client-go) may resolve the home dir
/// differently from k8x, so when no `KUBECONFIG` is set it gets the file k8x
/// itself resolves. Spawns nothing.
fn child_env(cwd: Option<PathBuf>) -> Result<(PathBuf, Vec<(OsString, OsString)>), HelmUnavailableReason> {
    let cwd = cwd.ok_or(HelmUnavailableReason::Failed)?;
    std::fs::create_dir_all(&cwd).map_err(|_| HelmUnavailableReason::Failed)?;
    let mut env = scrub_env(std::env::vars_os());
    pin_default_kubeconfig(&mut env, default_kubeconfig_path());
    Ok((cwd, env))
}

/// BLOCKING, spawns nothing (H4-4): everything `run_helm` needs that can fail
/// without touching the cluster — cwd, env, absolute `KUBECONFIG`, helm
/// located. Run BEFORE a mutation ticket is consumed, so such a failure does
/// not burn it. The `helm version` probe is NOT here (it stays under the slot).
fn helm_preflight(cwd: Option<PathBuf>) -> Result<(), (HelmUnavailableReason, String)> {
    let generic = |reason: HelmUnavailableReason| (reason, hint(reason).to_owned());
    let (_cwd, env) = child_env(cwd).map_err(generic)?;
    if !kubeconfig_is_absolute(&env) {
        return Err((
            HelmUnavailableReason::Failed,
            HELM_KUBECONFIG_RELATIVE_HINT.to_owned(),
        ));
    }
    if locate_program().is_none() {
        return Err(generic(HelmUnavailableReason::NotInstalled));
    }
    Ok(())
}

/// BLOCKING: one helm run (cwd, program lookup, scrubbed env, caps).
/// `Ok(stdout)` only on exit 0; otherwise a reason token. `mutation` selects
/// the mutation limits and `run_capped_mutation` (H4-6); reads keep `run_capped`.
fn run_helm(
    args: &[OsString],
    cwd: Option<PathBuf>,
    mutation: bool,
    cancel: &AtomicBool,
) -> Result<Vec<u8>, HelmUnavailableReason> {
    let (cwd, env) = child_env(cwd)?;
    // Backstop for `helm_preflight`, which runs the same check before
    // `consume`; the env may change between the two calls.
    if !kubeconfig_is_absolute(&env) {
        return Err(HelmUnavailableReason::Failed);
    }
    let program = helm_program(&env, &cwd, cancel)?;
    let raw = if mutation {
        run_capped_mutation(&program, args, &env, &RunLimits::mutate(cwd), cancel)
    } else {
        run_capped(&program, args, &env, &RunLimits::read(cwd), cancel)
    }
    .map_err(map_run_error)?;
    if raw.exit_ok {
        Ok(raw.stdout)
    } else {
        Err(classify_failure(false, &raw.stderr_head))
    }
}

/// `true` when every non-empty `KUBECONFIG` entry in the (scrubbed) child env
/// is an absolute path, or `KUBECONFIG` is absent or empty. A relative entry
/// would be resolved by helm against its private cwd, not the window's files —
/// the caller refuses to spawn (G2-33-2b LOW-2, fail closed). A non-empty
/// value with no non-empty path (separators only) is refused too (CS-H5 H5-2):
/// helm would fall back to its own default; the caller pins first.
#[must_use]
pub fn kubeconfig_is_absolute(env: &[(OsString, OsString)]) -> bool {
    env.iter()
        .filter(|(key, _)| key.to_str().is_some_and(|k| k.eq_ignore_ascii_case("KUBECONFIG")))
        .all(|(_, value)| {
            let mut paths = std::env::split_paths(value).filter(|entry| !entry.as_os_str().is_empty());
            match paths.next() {
                None => value.is_empty(),
                Some(first) => first.is_absolute() && paths.all(|entry| entry.is_absolute()),
            }
        })
}

/// Free the helm epoch entry of a destroyed window (CS-H5 H5-1). Called only
/// from `window::release_window`'s `Destroyed` branch.
pub fn forget_window_helm(state: &AppState, window_label: &str) {
    let dropped = state.helm.forget_window(window_label);
    if dropped > 0 {
        tracing::debug!(tickets = dropped, "dropped destroyed window helm tickets");
    }
}

/// Decode + mask `helm get values -o json`. The masked values travel as
/// COMPACT JSON (the UI pretty-prints) and are refused as `tooLarge` when
/// over [`k8x_helm::MAX_OUTPUT_BYTES`] (masking can grow the text;
/// G2-33-2b LOW-1).
#[must_use]
pub fn masked_values(stdout: &[u8], detail: ValuesDetail) -> HelmValuesResult {
    let Ok(value) = serde_json::from_slice::<serde_json::Value>(stdout) else {
        return HelmValuesResult::unavailable(HelmUnavailableReason::InvalidOutput);
    };
    match serde_json::to_string(&mask_values(&value, detail)) {
        Ok(values) if values.len() > k8x_helm::MAX_OUTPUT_BYTES => {
            HelmValuesResult::unavailable(HelmUnavailableReason::TooLarge)
        }
        Ok(values) => HelmValuesResult::Available { detail, values },
        Err(_) => HelmValuesResult::unavailable(HelmUnavailableReason::InvalidOutput),
    }
}

/// Mask `helm get manifest`. A split failure is `tooLarge` only when the text
/// is over the byte cap or has at least the document cap of separators;
/// any other split failure (e.g. content after a separator) is
/// `invalidOutput` (G2-33-2b NIT-3).
#[must_use]
pub fn masked_manifest(stdout: &[u8]) -> HelmManifestResult {
    let Ok(text) = std::str::from_utf8(stdout) else {
        return HelmManifestResult::unavailable(HelmUnavailableReason::InvalidOutput);
    };
    match mask_manifest(text) {
        Ok(manifest) => HelmManifestResult::Available { manifest },
        Err(_) => HelmManifestResult::unavailable(manifest_split_reason(text)),
    }
}

fn manifest_split_reason(text: &str) -> HelmUnavailableReason {
    use k8x_kube::multidoc::{HELM_MAX_DOCS, HELM_MAX_TEXT_BYTES};
    let separators = text
        .lines()
        .filter(|line| line.starts_with("---") || line.starts_with("..."))
        .count();
    if text.len() > HELM_MAX_TEXT_BYTES || separators >= HELM_MAX_DOCS {
        HelmUnavailableReason::TooLarge
    } else {
        HelmUnavailableReason::InvalidOutput
    }
}

fn out_reason_releases(out: &HelmReleasesResult) -> Option<HelmUnavailableReason> {
    match out {
        HelmReleasesResult::Available { .. } => None,
        HelmReleasesResult::Unavailable { reason, .. } => Some(*reason),
    }
}

fn log_read(
    cluster_id: &str,
    window: &tauri::WebviewWindow,
    op: &'static str,
    reason: &Option<HelmUnavailableReason>,
) {
    tracing::debug!(
        cluster = %cluster_id,
        window = %window.label(),
        op,
        unavailable = ?reason,
        "helm read"
    );
}

/// Clone the live connection's `Arc` and release the lock before any await.
/// Never auto-connects.
async fn connected(
    state: &tauri::State<'_, AppState>,
    cluster_id: &str,
) -> Result<Arc<ClusterConnection>, IpcError> {
    state
        .connections
        .lock()
        .await
        .get(cluster_id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound {
            message: not_connected_message(cluster_id),
        })
}

/// Opaque, process-unique identity of a connection (same scheme as
/// `multidoc.rs`): a reconnect (a new `Arc`) gets a new id; while the `Weak`
/// is kept the allocation cannot be reused, so pointer equality is exact.
fn conn_id(conn: &Arc<ClusterConnection>) -> u64 {
    static IDS: Mutex<Vec<(Weak<ClusterConnection>, u64)>> = Mutex::new(Vec::new());
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let mut ids = lock(&IDS);
    ids.retain(|(weak, _)| weak.strong_count() > 0);
    if let Some((_, id)) = ids
        .iter()
        .find(|(weak, _)| std::ptr::eq(weak.as_ptr(), Arc::as_ptr(conn)))
    {
        return *id;
    }
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    ids.push((Arc::downgrade(conn), id));
    id
}
