//! Single-use mutation tickets + the concurrency slots (design §1.3,
//! design-review A3, A4, A8). **Frozen stub (red).** PURE: no process, no
//! `ClusterConnection` — the IPC glue fetches history / manifest through
//! `run_capped`, hands them in, and runs the returned [`HelmCommand`] itself.

use std::sync::Arc;
use std::time::Duration;

use k8x_core::K8xError;
use k8x_core::risk::Risk;
use serde::Serialize;

use crate::mask::ImpactSummary;
use crate::{HelmOp, ReleaseRef, RevisionRow, TICKET_TTL, TICKETS_CAP, TICKETS_PER_WINDOW_CAP};

/// Who asks: the window and the cluster id `resolve_cluster` pinned.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HelmOwner {
    pub window_label: String,
    pub cluster_id: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum HelmAction {
    Rollback,
    Uninstall,
}

/// Ticket limits (`Default` = the constants).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HelmLimits {
    pub ttl: Duration,
    pub per_window: usize,
    pub total: usize,
}

impl Default for HelmLimits {
    fn default() -> Self {
        Self {
            ttl: TICKET_TTL,
            per_window: TICKETS_PER_WINDOW_CAP,
            total: TICKETS_CAP,
        }
    }
}

/// What the confirm dialog shows (wire: camelCase). `to_chart` / `to_status`
/// come from helm history (hostile text: labelled, sanitized upstream).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HelmPlan {
    pub confirm_id: String,
    pub action: HelmAction,
    pub release: ReleaseRef,
    /// The window's pinned kube context (shown in every dialog, R1).
    pub context: String,
    /// `Destructive` for BOTH rollback and uninstall (design-review A8).
    pub risk: Risk,
    pub to_revision: Option<u32>,
    pub to_chart: Option<String>,
    pub to_status: Option<String>,
    /// `true` for uninstall.
    pub typed_name_required: bool,
    pub summary: ImpactSummary,
}

/// What the glue runs after a successful [`HelmSession::consume`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct HelmCommand {
    pub op: HelmOp,
    pub context: String,
}

/// Why [`HelmSession::consume`] refused. Static tokens.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HelmGateError {
    /// Every helm slot (global or this window's) is taken — NOT consumed.
    Busy,
    /// Unknown / used / expired / revoked ticket, or another window /
    /// connection / cluster than the one that prepared it.
    UnknownTicket,
    /// `typed_name` missing or not EXACTLY the release name — NOT consumed.
    TypedName,
}

/// App-wide helm slots: ≤ [`crate::MAX_CONCURRENT`] total, ≤ 1 per window.
#[derive(Debug, Default)]
pub struct HelmSlots {}

impl HelmSlots {
    #[must_use]
    pub fn new() -> Self {
        Self {}
    }

    /// Take a slot for `window_label`; `None` when busy. The guard owns the
    /// `Arc` (it moves into `spawn_blocking`) and frees the slot on drop.
    #[must_use]
    pub fn try_acquire(self: &Arc<Self>, _window_label: &str) -> Option<SlotGuard> {
        // STUB (red).
        None
    }
}

/// Frees its slot on drop.
#[derive(Debug)]
pub struct SlotGuard {}

impl Drop for SlotGuard {
    fn drop(&mut self) {
        // STUB (red): the implementer releases the slot here.
    }
}

/// Ticket store. Evicts the window's oldest over the per-window cap and the
/// process-wide oldest over the total cap (same policy as `MutationSession`).
#[derive(Debug, Default)]
pub struct HelmSession {}

impl HelmSession {
    #[must_use]
    pub fn new() -> Self {
        Self {}
    }

    #[must_use]
    pub fn with_limits(_limits: HelmLimits) -> Self {
        Self {}
    }

    /// Plan a rollback to `revision`. `history` = rows the glue got from
    /// `helm history`; `manifest_text` = the raw manifest of the TARGET
    /// revision (summarized via `summarize_manifest`, never kept).
    ///
    /// # Errors
    /// `IpcValidation` naming `revision` when `revision` is not in `history`;
    /// naming `release` / `namespace` for an invalid [`ReleaseRef`].
    pub fn prepare_rollback(
        &self,
        _owner: &HelmOwner,
        _conn_id: u64,
        _release: &ReleaseRef,
        _revision: u32,
        _history: &[RevisionRow],
        _manifest_text: &str,
    ) -> Result<HelmPlan, K8xError> {
        // STUB (red).
        Err(K8xError::IpcValidation("helm session stub".to_owned()))
    }

    /// Plan an uninstall; `manifest_text` = the CURRENT manifest.
    ///
    /// # Errors
    /// `IpcValidation` for an invalid [`ReleaseRef`].
    pub fn prepare_uninstall(
        &self,
        _owner: &HelmOwner,
        _conn_id: u64,
        _release: &ReleaseRef,
        _manifest_text: &str,
    ) -> Result<HelmPlan, K8xError> {
        // STUB (red).
        Err(K8xError::IpcValidation("helm session stub".to_owned()))
    }

    /// Order: (1) acquire a slot — busy ⇒ `Busy`, ticket untouched; (2) find
    /// the ticket bound to this window label, `conn_id`, cluster id —
    /// otherwise `UnknownTicket`; (3) uninstall: `typed_name` exact match —
    /// else `TypedName` (ticket kept, slot released); (4) consume (single
    /// use) and return the command + the slot guard.
    ///
    /// # Errors
    /// [`HelmGateError`].
    pub fn consume(
        &self,
        _owner: &HelmOwner,
        _conn_id: u64,
        _confirm_id: &str,
        _typed_name: Option<&str>,
        _slots: &Arc<HelmSlots>,
    ) -> Result<(HelmCommand, SlotGuard), HelmGateError> {
        // STUB (red).
        Err(HelmGateError::UnknownTicket)
    }

    /// Drop every ticket of a window; returns how many.
    pub fn close_window(&self, _window_label: &str) -> usize {
        // STUB (red).
        0
    }

    /// Drop every ticket of a cluster; returns how many.
    pub fn close_cluster(&self, _cluster_id: &str) -> usize {
        // STUB (red).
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
