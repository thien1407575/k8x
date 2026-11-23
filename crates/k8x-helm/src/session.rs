//! Single-use mutation tickets + the concurrency slots (design §1.3,
//! design-review A3, A4, A8). PURE: no process, no `ClusterConnection` — the
//! IPC glue fetches history / manifest through `run_capped`, hands them in,
//! and runs the returned [`HelmCommand`] itself.

use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use k8x_core::risk::Risk;
use serde::Serialize;

use crate::mask::{ImpactSummary, summarize_manifest};
use crate::{
    HelmOp, MAX_CONCURRENT, MAX_CONCURRENT_READS, MAX_READS_PER_WINDOW, ReleaseRef, RevisionRow, TICKET_TTL,
    TICKETS_CAP, TICKETS_PER_WINDOW_CAP,
};

/// Prefix of every helm confirm id.
const TICKET_ID_PREFIX: &str = "h-";

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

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

/// Window labels currently holding a slot. Manual `Debug`: count only.
#[derive(Default)]
struct SlotTable(Mutex<Vec<String>>);

impl std::fmt::Debug for SlotTable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SlotTable")
            .field("held", &lock(&self.0).len())
            .finish()
    }
}

/// App-wide helm slots: ≤ [`crate::MAX_CONCURRENT`] total, ≤ 1 per window.
#[derive(Debug, Default)]
pub struct HelmSlots {
    held: SlotTable,
}

impl HelmSlots {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Take a slot for `window_label`; `None` when busy. The guard owns the
    /// `Arc` (it moves into `spawn_blocking`) and frees the slot on drop.
    #[must_use]
    pub fn try_acquire(self: &Arc<Self>, window_label: &str) -> Option<SlotGuard> {
        let mut held = lock(&self.held.0);
        if held.len() >= MAX_CONCURRENT || held.iter().any(|w| w == window_label) {
            return None;
        }
        held.push(window_label.to_owned());
        Some(SlotGuard {
            slots: Arc::clone(self),
            window_label: window_label.to_owned(),
        })
    }

    fn release(&self, window_label: &str) {
        let mut held = lock(&self.held.0);
        if let Some(pos) = held.iter().position(|w| w == window_label) {
            held.remove(pos);
        }
    }
}

/// Frees its slot on drop.
pub struct SlotGuard {
    slots: Arc<HelmSlots>,
    window_label: String,
}

impl std::fmt::Debug for SlotGuard {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("SlotGuard").finish_non_exhaustive()
    }
}

impl Drop for SlotGuard {
    fn drop(&mut self) {
        self.slots.release(&self.window_label);
    }
}

/// App-wide helm READ slots (G2-33-2b MED-1): ≤ [`crate::MAX_CONCURRENT_READS`]
/// total, ≤ [`crate::MAX_READS_PER_WINDOW`] per window. Independent of
/// [`HelmSlots`] (mutations): a read never takes or blocks a mutation slot.
/// Full ⇒ `None` immediately (no queueing).
#[derive(Debug, Default)]
pub struct HelmReadSlots {
    held: SlotTable,
}

impl HelmReadSlots {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    /// Take a read slot for `window_label`; `None` when busy. The guard owns
    /// the `Arc` (it moves into `spawn_blocking`) and frees the slot on drop
    /// (success, error, timeout, cancel or panic unwind alike).
    #[must_use]
    pub fn try_acquire(self: &Arc<Self>, window_label: &str) -> Option<ReadSlotGuard> {
        let mut held = lock(&self.held.0);
        let mine = held.iter().filter(|w| *w == window_label).count();
        if held.len() >= MAX_CONCURRENT_READS || mine >= MAX_READS_PER_WINDOW {
            return None;
        }
        held.push(window_label.to_owned());
        Some(ReadSlotGuard {
            slots: Arc::clone(self),
            window_label: window_label.to_owned(),
        })
    }

    /// Read slots currently held (all windows).
    #[must_use]
    pub fn held(&self) -> usize {
        lock(&self.held.0).len()
    }

    fn release(&self, window_label: &str) {
        let mut held = lock(&self.held.0);
        if let Some(pos) = held.iter().position(|w| w == window_label) {
            held.remove(pos);
        }
    }
}

/// Frees its read slot on drop.
pub struct ReadSlotGuard {
    slots: Arc<HelmReadSlots>,
    window_label: String,
}

impl std::fmt::Debug for ReadSlotGuard {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ReadSlotGuard").finish_non_exhaustive()
    }
}

impl Drop for ReadSlotGuard {
    fn drop(&mut self) {
        self.slots.release(&self.window_label);
    }
}

/// One stored ticket.
struct Ticket {
    id: String,
    window_label: String,
    cluster_id: String,
    conn_id: u64,
    command: HelmCommand,
    created: Instant,
}

#[derive(Default)]
struct Store {
    tickets: Vec<Ticket>,
    next_id: u64,
    /// Per-window epoch (CS-H4 H4-3), bumped by `close_window` in the SAME
    /// critical section that drops the window's tickets. Absent = 0.
    epochs: std::collections::HashMap<String, u64>,
    /// Epoch read for a window with no entry (CS-H5 H5-1). Raised past every
    /// removed entry by `forget_window`, so an epoch read before a window was
    /// forgotten never equals one read after it.
    floor: u64,
}

/// The ticket store behind a mutex. Manual `Debug`: counts only (release
/// names never print).
#[derive(Default)]
struct Tickets(Mutex<Store>);

impl std::fmt::Debug for Tickets {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Tickets")
            .field("len", &lock(&self.0).tickets.len())
            .finish()
    }
}

/// Ticket store. Evicts the window's oldest over the per-window cap and the
/// process-wide oldest over the total cap (same policy as `MutationSession`).
#[derive(Debug, Default)]
pub struct HelmSession {
    limits: HelmLimits,
    tickets: Tickets,
}

impl HelmSession {
    #[must_use]
    pub fn new() -> Self {
        Self::default()
    }

    #[must_use]
    pub fn with_limits(limits: HelmLimits) -> Self {
        Self {
            limits,
            tickets: Tickets::default(),
        }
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
        owner: &HelmOwner,
        conn_id: u64,
        release: &ReleaseRef,
        revision: u32,
        history: &[RevisionRow],
        manifest_text: &str,
    ) -> Result<HelmPlan, K8xError> {
        release.validate()?;
        let Some(target) = history.iter().find(|r| r.revision == revision && revision != 0) else {
            return Err(K8xError::IpcValidation(
                "invalid revision: not in the release history".to_owned(),
            ));
        };
        let command = HelmCommand {
            op: HelmOp::Rollback {
                release: release.clone(),
                revision,
            },
            context: owner.cluster_id.clone(),
        };
        let confirm_id = self.issue(owner, conn_id, command);
        Ok(HelmPlan {
            confirm_id,
            action: HelmAction::Rollback,
            release: release.clone(),
            context: owner.cluster_id.clone(),
            risk: Risk::Destructive,
            to_revision: Some(revision),
            to_chart: Some(target.chart.clone()),
            to_status: Some(target.status.clone()),
            typed_name_required: false,
            summary: summarize_manifest(manifest_text, &release.namespace),
        })
    }

    /// Plan an uninstall; `manifest_text` = the CURRENT manifest.
    ///
    /// # Errors
    /// `IpcValidation` for an invalid [`ReleaseRef`].
    pub fn prepare_uninstall(
        &self,
        owner: &HelmOwner,
        conn_id: u64,
        release: &ReleaseRef,
        manifest_text: &str,
    ) -> Result<HelmPlan, K8xError> {
        release.validate()?;
        let command = HelmCommand {
            op: HelmOp::Uninstall(release.clone()),
            context: owner.cluster_id.clone(),
        };
        let confirm_id = self.issue(owner, conn_id, command);
        Ok(HelmPlan {
            confirm_id,
            action: HelmAction::Uninstall,
            release: release.clone(),
            context: owner.cluster_id.clone(),
            risk: Risk::Destructive,
            to_revision: None,
            to_chart: None,
            to_status: None,
            typed_name_required: true,
            summary: summarize_manifest(manifest_text, &release.namespace),
        })
    }

    /// Store a ticket (evicting per the caps) and return its id.
    fn issue(&self, owner: &HelmOwner, conn_id: u64, command: HelmCommand) -> String {
        let mut store = lock(&self.tickets.0);
        let ttl = self.limits.ttl;
        store.tickets.retain(|t| t.created.elapsed() < ttl);
        store.next_id = store.next_id.saturating_add(1);
        let id = format!("{TICKET_ID_PREFIX}{}", store.next_id);
        store.tickets.push(Ticket {
            id: id.clone(),
            window_label: owner.window_label.clone(),
            cluster_id: owner.cluster_id.clone(),
            conn_id,
            command,
            created: Instant::now(),
        });
        // Insertion order == age order: the first match is the oldest.
        while store
            .tickets
            .iter()
            .filter(|t| t.window_label == owner.window_label)
            .count()
            > self.limits.per_window
        {
            let Some(pos) = store
                .tickets
                .iter()
                .position(|t| t.window_label == owner.window_label)
            else {
                break;
            };
            store.tickets.remove(pos);
        }
        while store.tickets.len() > self.limits.total {
            store.tickets.remove(0);
        }
        id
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
        owner: &HelmOwner,
        conn_id: u64,
        confirm_id: &str,
        typed_name: Option<&str>,
        slots: &Arc<HelmSlots>,
    ) -> Result<(HelmCommand, SlotGuard), HelmGateError> {
        // (1) The slot first: a busy slot never touches the ticket (A4).
        let guard = slots
            .try_acquire(&owner.window_label)
            .ok_or(HelmGateError::Busy)?;
        let mut store = lock(&self.tickets.0);
        // (2) Find + bind.
        let Some(pos) = store.tickets.iter().position(|t| t.id == confirm_id) else {
            return Err(HelmGateError::UnknownTicket);
        };
        let expired = store
            .tickets
            .get(pos)
            .is_none_or(|t| t.created.elapsed() >= self.limits.ttl);
        if expired {
            store.tickets.remove(pos);
            return Err(HelmGateError::UnknownTicket);
        }
        let Some(ticket) = store.tickets.get(pos) else {
            return Err(HelmGateError::UnknownTicket);
        };
        if ticket.window_label != owner.window_label
            || ticket.cluster_id != owner.cluster_id
            || ticket.conn_id != conn_id
        {
            return Err(HelmGateError::UnknownTicket);
        }
        // (3) Uninstall: the exact release name (A8).
        if let HelmOp::Uninstall(release) = &ticket.command.op
            && typed_name != Some(release.name.as_str())
        {
            return Err(HelmGateError::TypedName);
        }
        // (4) Single use.
        let ticket = store.tickets.remove(pos);
        Ok((ticket.command, guard))
    }

    /// Drop every ticket of a window; returns how many.
    pub fn close_window(&self, window_label: &str) -> usize {
        let mut store = lock(&self.tickets.0);
        let floor = store.floor;
        let epoch = store.epochs.entry(window_label.to_owned()).or_insert(floor);
        *epoch = epoch.saturating_add(1);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.window_label != window_label);
        before - store.tickets.len()
    }

    /// The window's epoch: 0 until its first `close_window`, then +1 per close.
    /// A caller snapshots it before reading and compares after preparing: a
    /// change means the window was closed or reloaded in between.
    #[must_use]
    pub fn epoch(&self, window_label: &str) -> u64 {
        let store = lock(&self.tickets.0);
        store.epochs.get(window_label).copied().unwrap_or(store.floor)
    }

    /// The window is DESTROYED (its label is never reused). Drops its tickets
    /// (returns how many) and frees its epoch entry so `Store.epochs` stays
    /// bounded. The store-wide floor is raised past the removed value in the
    /// same critical section, so a snapshot taken earlier never equals a later
    /// read (a prepare in flight still sees a change and revokes).
    pub fn forget_window(&self, window_label: &str) -> usize {
        let mut store = lock(&self.tickets.0);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.window_label != window_label);
        let dropped = before - store.tickets.len();
        let read = store.epochs.remove(window_label).unwrap_or(store.floor);
        store.floor = store.floor.max(read).saturating_add(1);
        dropped
    }

    /// Number of windows holding a stored epoch entry (`close_window` adds,
    /// `forget_window` removes). Bounded-growth observable.
    #[must_use]
    pub fn tracked_windows(&self) -> usize {
        lock(&self.tickets.0).epochs.len()
    }

    /// Remove ticket `confirm_id` only when its window, cluster and connection
    /// match `owner` / `conn_id`; `true` when one was removed. Never issues.
    pub fn revoke(&self, owner: &HelmOwner, conn_id: u64, confirm_id: &str) -> bool {
        let mut store = lock(&self.tickets.0);
        let Some(pos) = store.tickets.iter().position(|t| {
            t.id == confirm_id
                && t.window_label == owner.window_label
                && t.cluster_id == owner.cluster_id
                && t.conn_id == conn_id
        }) else {
            return false;
        };
        store.tickets.remove(pos);
        true
    }

    /// Drop every ticket of a cluster; returns how many.
    pub fn close_cluster(&self, cluster_id: &str) -> usize {
        let mut store = lock(&self.tickets.0);
        let before = store.tickets.len();
        store.tickets.retain(|t| t.cluster_id != cluster_id);
        before - store.tickets.len()
    }

    #[must_use]
    pub fn len(&self) -> usize {
        lock(&self.tickets.0).tickets.len()
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.len() == 0
    }
}
