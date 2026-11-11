//! Live pods table feed (CS-06, Zone B).
//!
//! Turns `kube::runtime::watcher` events into **row deltas** for the UI
//! (`watch-batch` event, ipc-contract §6.4) — unlike the frozen CS-03
//! [`crate::watch::watch_pods`], which emits metadata only for the CLI.
//!
//! Design (openspec/changes/cs-06-live-table/design.md §Rust):
//! - [`PodTableSync`] — pure state machine: watcher event → [`PodWatchUpdate`]s.
//!   `Init`/`InitDone` become `ResyncStart`/`ResyncDone` markers so the UI can
//!   swap the whole set atomically after a 410-Gone relist (rows deleted while
//!   the watch was down disappear on swap). Enforces the hard row cap.
//! - [`DeltaCoalescer`] — pure: dedupe by `uid` between markers, bounded batch size.
//! - [`size_gate`] — pure UXR-10 decision from a cheap metadata probe.
//! - [`watch_pod_table`] — async loop on `kube::runtime::watcher` (relist,
//!   reconnect, backoff stay the library's job — ADR-003); transient errors
//!   surface as [`PodWatchUpdate::Reconnecting`], fatal ones as `Err`.
//!
//! Security: rows are the safe [`PodRow`] DTO (+ uid / resourceVersion /
//! creationTimestamp) — never raw objects, labels, annotations or env; every
//! IPC-originated argument is validated here as well as at the command
//! boundary (namespace RFC 1123, selectors ≤ 4 KB, no control chars).
//!
//! STUB (red commit): bodies are placeholders — the implementer fills them in.

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use kube::runtime::watcher;
use serde::Serialize;

use k8x_core::K8xError;

use crate::client::ClusterConnection;
use crate::resources::{ListRequest, PodRow};

/// UXR-10 / ui-shell §13.10: default large-list threshold (objects).
pub const DEFAULT_LARGE_LIST_THRESHOLD: u32 = 2000;
/// Absolute ceiling for one subscription, even after "Load anyway"
/// (bounded memory — design.md threat model).
pub const HARD_MAX_ROWS: u32 = 50_000;
/// ipc-contract §8.3: label/field selector ≤ 4 KB.
pub const MAX_SELECTOR_LEN: usize = 4096;
/// Max deltas in one `watch-batch` event (large resyncs are chunked).
pub const MAX_BATCH_DELTAS: usize = 500;

/// One upserted row (wire, camelCase). Identity = `uid`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodUpsert {
    pub uid: String,
    pub resource_version: String,
    /// RFC 3339 `metadata.creationTimestamp` — UI computes a live age from it
    /// (ipc-contract §11.9 fallback: `createdAt` → `row.ageSecs` + receive time).
    pub created_at: Option<String>,
    pub row: PodRow,
}

/// Row identity for deletes (wire, camelCase).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodKey {
    pub uid: String,
}

/// One entry of a `watch-batch` (wire: internally tagged `op`, camelCase).
///
/// `{"op":"resyncStart"}` · `{"op":"upsert", uid, resourceVersion, createdAt, row}` ·
/// `{"op":"delete", uid}` · `{"op":"resyncDone"}`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(tag = "op", rename_all = "camelCase")]
pub enum PodDelta {
    /// A full (re)list begins: UI stages the following upserts.
    ResyncStart,
    // Boxed: keeps the enum small (clippy::large_enum_variant); serde/specta
    // see through `Box` — wire shape unchanged.
    Upsert(Box<PodUpsert>),
    Delete(PodKey),
    /// The (re)list is complete: UI replaces its rows with the staged set.
    ResyncDone,
}

/// Signals from the watch loop to the IPC pump (NOT a wire type — the app
/// maps them to `WatchBatch.deltas` / `WatchStatus`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PodWatchUpdate {
    Delta(PodDelta),
    /// Healthy and current (after `ResyncDone`, or first event after errors).
    Live,
    /// Transient watcher error; kube-runtime is backing off and will retry.
    /// `attempt` counts consecutive errors, starting at 1.
    Reconnecting {
        attempt: u32,
    },
    /// Size gate or hard cap tripped; the watch stops (terminal).
    /// `count` is exact when known, otherwise a lower bound.
    TooLarge {
        count: u32,
        limit: u32,
    },
}

/// Pure watcher-event → update state machine (one per subscription).
#[derive(Debug)]
pub struct PodTableSync {
    max_rows: u32,
}

impl PodTableSync {
    /// `max_rows` = hard cap on distinct uids (live set or resync set).
    #[must_use]
    pub fn new(max_rows: u32) -> Self {
        Self { max_rows }
    }

    /// Map one watcher event. Contract (design.md §PodTableSync):
    /// - `Init` → `[Delta(ResyncStart)]`
    /// - `InitApply(p)` → `[Delta(Upsert)]` (counted against `max_rows`)
    /// - `InitDone` → `[Delta(ResyncDone), Live]`
    /// - `Apply(p)` → `[Delta(Upsert)]`, preceded by `Live` if the previous
    ///   signal was `Reconnecting`
    /// - `Delete(p)` → `[Delta(Delete)]` (same `Live` rule)
    /// - cap exceeded → `[TooLarge { count, limit: max_rows }]`, then stopped:
    ///   every later call returns `[]`
    /// - pods without `metadata.uid` are skipped (`[]`).
    pub fn on_event(&mut self, ev: &watcher::Event<Pod>, now: Timestamp) -> Vec<PodWatchUpdate> {
        let _ = (ev, now, self.max_rows);
        Vec::new()
    }

    /// A transient (non-fatal) watcher error happened → `[Reconnecting { attempt }]`
    /// with `attempt` = consecutive error count (1, 2, …); `[]` once stopped.
    pub fn on_transient_error(&mut self) -> Vec<PodWatchUpdate> {
        Vec::new()
    }

    /// True after `TooLarge` was emitted.
    #[must_use]
    pub fn is_stopped(&self) -> bool {
        false
    }
}

/// Pure batcher between the watch loop and the 50 ms IPC tick.
#[derive(Debug)]
pub struct DeltaCoalescer {
    max_batch: usize,
}

impl DeltaCoalescer {
    #[must_use]
    pub fn new(max_batch: usize) -> Self {
        Self { max_batch }
    }

    /// Queue one delta. Between two markers (`ResyncStart`/`ResyncDone`) a
    /// later `Upsert`/`Delete` for the same `uid` replaces the earlier one in
    /// place (first-seen position, last value). Markers are never merged or
    /// reordered and deltas never move across a marker.
    pub fn push(&mut self, delta: PodDelta) {
        let _ = delta;
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        true
    }

    /// Drain at most `max_batch` deltas in queue order (`[]` when empty).
    pub fn drain_batch(&mut self) -> Vec<PodDelta> {
        let _ = self.max_batch;
        Vec::new()
    }
}

/// Result of a cheap `list_metadata` probe (design.md §Size gate).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ListProbe {
    /// Items returned by the probe page.
    pub returned: u32,
    /// `metadata.remainingItemCount` — absent when selectors are used.
    pub remaining: Option<u64>,
    /// `metadata.continue` was non-empty.
    pub has_continue: bool,
}

/// UXR-10 decision.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SizeGate {
    /// ≤ threshold — subscribe normally.
    Within,
    /// > threshold — do not watch; `count` exact or lower bound (saturating).
    TooLarge { count: u32 },
    /// Probe page too small to decide (no `remainingItemCount`, more pages):
    /// re-probe with `limit = threshold + 1`.
    Undetermined,
}

/// Pure size gate: `returned + remaining` when known; otherwise `returned`
/// alone, `Undetermined` if more pages exist but `returned ≤ threshold`.
/// Equal to the threshold is `Within`.
#[must_use]
pub fn size_gate(probe: &ListProbe, threshold: u32) -> SizeGate {
    let _ = (probe, threshold);
    SizeGate::Undetermined
}

/// Validate a label/field selector coming from IPC: non-blank, ≤
/// [`MAX_SELECTOR_LEN`] bytes, no ASCII control characters.
/// `field` names the argument in the message (D7); the raw value is never echoed.
///
/// # Errors
/// [`K8xError::IpcValidation`] naming `field`.
pub fn validate_selector(field: &str, value: &str) -> Result<(), K8xError> {
    let _ = value;
    Err(K8xError::IpcValidation(format!(
        "`{field}`: not implemented (CS-06 stub)"
    )))
}

/// Selector-aware error hint (UXR-29 #6): a 400 `BadRequest` from list/watch
/// with selectors means the apiserver rejected the label/field selector —
/// replace the generic hint with an actionable, body-free one that contains
/// the word "selector". Every other error is returned unchanged.
#[must_use]
pub fn refine_selector_error(err: K8xError) -> K8xError {
    err
}

/// Options for [`watch_pod_table`].
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PodWatchOptions {
    /// UXR-10 threshold (default [`DEFAULT_LARGE_LIST_THRESHOLD`]).
    pub threshold: u32,
    /// User chose "Load anyway": skip the size gate (hard cap still applies).
    pub allow_large: bool,
}

impl Default for PodWatchOptions {
    fn default() -> Self {
        Self {
            threshold: DEFAULT_LARGE_LIST_THRESHOLD,
            allow_large: false,
        }
    }
}

/// Watch pods as table rows until the receiver is dropped, the size gate /
/// hard cap trips (`TooLarge`, then `Ok(())`), or a fatal error occurs.
///
/// 1. validate namespace (`validate_namespace`) and selectors ([`validate_selector`]);
/// 2. unless `allow_large`: probe with `list_metadata` (limit 1, then
///    `threshold + 1` if [`SizeGate::Undetermined`]) → `TooLarge` ends here;
/// 3. `kube::runtime::watcher` + `default_backoff()`, events through
///    [`PodTableSync`] (cap [`HARD_MAX_ROWS`]) into `out` (bounded; `send().await`
///    = backpressure; closed receiver → `Ok(())` promptly);
/// 4. fatal errors (400/401/403/404/422, auth) → `Err` mapped by
///    `map_kube_error` (never echoes response bodies); others → `Reconnecting`.
///
/// # Errors
/// [`K8xError::IpcValidation`] on bad arguments; mapped [`K8xError`] on fatal
/// API errors.
pub async fn watch_pod_table(
    conn: &ClusterConnection,
    req: &ListRequest,
    opts: PodWatchOptions,
    out: tokio::sync::mpsc::Sender<PodWatchUpdate>,
) -> Result<(), K8xError> {
    let _ = (conn, req, opts, out);
    Err(K8xError::IpcValidation(
        "watch_pod_table: not implemented (CS-06 stub)".to_owned(),
    ))
}
