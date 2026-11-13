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
//! creationTimestamp) — never raw objects, annotations or env; every
//! IPC-originated argument is validated here as well as at the command
//! boundary (namespace RFC 1123, selectors ≤ 4 KB, no control chars).
//!
//! CS-06b-2a (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Rust —
//! frozen): labels are **opt-in** per subscription
//! ([`PodTableSync::with_labels`] / [`watch_pod_table_with`]) for `-L` /
//! `--show-labels`. The default path ([`PodTableSync::new`],
//! [`watch_pod_table`]) never carries labels and its wire bytes are unchanged
//! (`labels` is omitted, not `null`). Labels are untrusted cluster data:
//! [`pod_labels`] sanitizes + caps them (count, chars, total bytes) and
//! redacts values of secret-looking keys (same policy as `describe`). Labels
//! are never logged.

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use futures::StreamExt;
use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use kube::api::{Api, ListParams};
use kube::runtime::{WatchStreamExt, watcher};
use serde::Serialize;

use k8x_core::K8xError;
use k8x_core::redact::REDACTED;

use crate::client::ClusterConnection;
use crate::describe::{KeyValue, is_sensitive_name};
use crate::error::map_kube_error;
use crate::resources::{ListRequest, PodRow, pod_row, validate_namespace};
use crate::sanitize::sanitize_capped;
use crate::watch::fatal_watch_error;

/// UXR-10 / ui-shell §13.10: default large-list threshold (objects).
pub const DEFAULT_LARGE_LIST_THRESHOLD: u32 = 2000;
/// Absolute ceiling for one subscription, even after "Load anyway"
/// (bounded memory — design.md threat model).
pub const HARD_MAX_ROWS: u32 = 50_000;
/// ipc-contract §8.3: label/field selector ≤ 4 KB.
pub const MAX_SELECTOR_LEN: usize = 4096;
/// Max deltas in one `watch-batch` event (large resyncs are chunked).
pub const MAX_BATCH_DELTAS: usize = 500;
/// Upper bound for one size-gate probe (kube 5 has no default read timeout;
/// DEV-WORKFLOW §4.2 — security-review HIGH-1).
pub const PROBE_TIMEOUT: Duration = Duration::from_secs(30);

/// Static, body-free hint for a 400 rejected selector (UXR-29 #6) — never
/// interpolate `Status.message` or the raw selector into it (threat model).
const SELECTOR_HINT: &str = "the API server rejected the label/field selector — \
check the syntax (same as kubectl -l / --field-selector) and retry";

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
    /// CS-06b-2a: present only on subscriptions that asked for labels
    /// (`includeLabels`); omitted from the wire otherwise (CS-06 bytes unchanged).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub labels: Option<PodLabels>,
}

/// CS-06b-2a: max labels per row ([`pod_labels`]); more → `truncated`.
pub const MAX_ROW_LABELS: usize = 32;
/// CS-06b-2a: char cap of one label key (DNS-1123 prefix 253 + `/` + name 63).
pub const MAX_ROW_LABEL_KEY_CHARS: usize = 317;
/// CS-06b-2a: char cap of one label value (Kubernetes maximum).
pub const MAX_ROW_LABEL_VALUE_CHARS: usize = 63;
/// CS-06b-2a: total UTF-8 bytes (`key.len() + value.len()`, after
/// sanitize/cap/redaction) of all labels of one row; the entry that would
/// exceed it and every later one are dropped (`truncated`).
pub const MAX_ROW_LABELS_BYTES: usize = 4096;

/// CS-06b-2a: a row's labels (wire, camelCase) — sanitized, capped, sorted by
/// raw key; values of secret-looking keys replaced by `k8x_core::redact::REDACTED`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct PodLabels {
    /// Sorted by raw key, ≤ [`MAX_ROW_LABELS`] items, ≤ [`MAX_ROW_LABELS_BYTES`].
    pub items: Vec<KeyValue>,
    /// At least one label was dropped by the count or byte cap.
    pub truncated: bool,
}

/// CS-06b-2a: sanitized + capped labels of `pod` (design.md §Label policy —
/// frozen). In `BTreeMap` (raw key) order:
/// - key → `sanitize_capped(key, MAX_ROW_LABEL_KEY_CHARS)`;
/// - value → `REDACTED` when the RAW key is secret-looking (the `describe`
///   name policy, `describe::is_sensitive_name`), else
///   `sanitize_capped(value, MAX_ROW_LABEL_VALUE_CHARS)`;
/// - stop and set `truncated` when [`MAX_ROW_LABELS`] items are taken and
///   more remain, or when adding the next entry would push
///   `Σ key.len() + value.len()` over [`MAX_ROW_LABELS_BYTES`];
/// - no labels → `PodLabels::default()`.
///
/// Never panics, never logs.
#[must_use]
pub fn pod_labels(pod: &Pod) -> PodLabels {
    let Some(map) = pod.metadata.labels.as_ref() else {
        return PodLabels::default();
    };
    let mut out = PodLabels::default();
    // Σ key.len() + value.len() (UTF-8 bytes, after sanitize/cap/redaction).
    let mut bytes = 0usize;
    for (raw_key, raw_value) in map {
        if out.items.len() >= MAX_ROW_LABELS {
            out.truncated = true;
            break;
        }
        let key = sanitize_capped(raw_key, MAX_ROW_LABEL_KEY_CHARS);
        // Redaction is decided on the RAW key (before sanitize/cap).
        let value = if is_sensitive_name(raw_key) {
            REDACTED.to_owned()
        } else {
            sanitize_capped(raw_value, MAX_ROW_LABEL_VALUE_CHARS)
        };
        let cost = key.len() + value.len();
        if bytes + cost > MAX_ROW_LABELS_BYTES {
            out.truncated = true;
            break;
        }
        bytes += cost;
        out.items.push(KeyValue { key, value });
    }
    out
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

/// Build the upsert signal for a pod with a known `uid` (row = safe DTO;
/// annotations/spec/env never leave `pod_row`; labels only when opted in).
fn upsert_update(pod: &Pod, uid: &str, now: Timestamp, include_labels: bool) -> PodWatchUpdate {
    PodWatchUpdate::Delta(PodDelta::Upsert(Box::new(PodUpsert {
        uid: uid.to_owned(),
        resource_version: pod.metadata.resource_version.clone().unwrap_or_default(),
        created_at: pod.metadata.creation_timestamp.as_ref().map(|t| t.0.to_string()),
        row: pod_row(pod, now),
        labels: include_labels.then(|| pod_labels(pod)),
    })))
}

/// Pure watcher-event → update state machine (one per subscription).
#[derive(Debug)]
pub struct PodTableSync {
    max_rows: u32,
    /// uids of the current live set.
    live: HashSet<String>,
    /// uids staged by the running (re)list; `Some` between `Init` and
    /// `InitDone`, then it becomes the live set (swap drops rows that
    /// vanished while the watch was down).
    resync: Option<HashSet<String>>,
    /// consecutive transient errors (resets on `Live`).
    errors: u32,
    /// last signal was `Reconnecting` → the next `Apply`/`Delete` prepends `Live`.
    reconnecting: bool,
    /// `TooLarge` emitted → every later call returns `[]`.
    stopped: bool,
    /// CS-06b-2a: attach [`pod_labels`] to every upsert.
    include_labels: bool,
}

impl PodTableSync {
    /// `max_rows` = hard cap on distinct uids (live set or resync set).
    #[must_use]
    pub fn new(max_rows: u32) -> Self {
        Self {
            max_rows,
            live: HashSet::new(),
            resync: None,
            errors: 0,
            reconnecting: false,
            stopped: false,
            include_labels: false,
        }
    }

    /// CS-06b-2a: like [`PodTableSync::new`] but every `Upsert` carries
    /// `labels: Some(pod_labels(pod))` (a pod without labels →
    /// `Some(PodLabels::default())`). Everything else is identical.
    #[must_use]
    pub fn with_labels(max_rows: u32) -> Self {
        let mut sync = Self::new(max_rows);
        sync.include_labels = true;
        sync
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
        if self.stopped {
            return Vec::new();
        }
        match ev {
            watcher::Event::Init => {
                self.resync = Some(HashSet::new());
                vec![PodWatchUpdate::Delta(PodDelta::ResyncStart)]
            }
            watcher::Event::InitApply(pod) => {
                let Some(uid) = pod.metadata.uid.as_deref() else {
                    return Vec::new();
                };
                // Counted against the resync set (defensive `get_or_insert`:
                // InitApply without Init cannot happen, but must not panic).
                let staged = self.resync.get_or_insert_with(HashSet::new);
                staged.insert(uid.to_owned());
                let staged_len = staged.len();
                if staged_len > usize::try_from(self.max_rows).unwrap_or(usize::MAX) {
                    return self.trip_hard_cap(staged_len);
                }
                vec![upsert_update(pod, uid, now, self.include_labels)]
            }
            watcher::Event::InitDone => {
                if let Some(staged) = self.resync.take() {
                    self.live = staged;
                }
                self.mark_live();
                vec![PodWatchUpdate::Delta(PodDelta::ResyncDone), PodWatchUpdate::Live]
            }
            watcher::Event::Apply(pod) => {
                let Some(uid) = pod.metadata.uid.as_deref() else {
                    return Vec::new();
                };
                self.live.insert(uid.to_owned());
                if self.live.len() > usize::try_from(self.max_rows).unwrap_or(usize::MAX) {
                    return self.trip_hard_cap(self.live.len());
                }
                let mut out = Vec::with_capacity(2);
                if self.reconnecting {
                    self.mark_live();
                    out.push(PodWatchUpdate::Live);
                }
                out.push(upsert_update(pod, uid, now, self.include_labels));
                out
            }
            watcher::Event::Delete(pod) => {
                let Some(uid) = pod.metadata.uid.as_deref() else {
                    return Vec::new();
                };
                self.live.remove(uid);
                let mut out = Vec::with_capacity(2);
                if self.reconnecting {
                    self.mark_live();
                    out.push(PodWatchUpdate::Live);
                }
                out.push(PodWatchUpdate::Delta(PodDelta::Delete(PodKey {
                    uid: uid.to_owned(),
                })));
                out
            }
        }
    }

    /// A transient (non-fatal) watcher error happened → `[Reconnecting { attempt }]`
    /// with `attempt` = consecutive error count (1, 2, …); `[]` once stopped.
    pub fn on_transient_error(&mut self) -> Vec<PodWatchUpdate> {
        if self.stopped {
            return Vec::new();
        }
        self.errors = self.errors.saturating_add(1);
        self.reconnecting = true;
        vec![PodWatchUpdate::Reconnecting { attempt: self.errors }]
    }

    /// True after `TooLarge` was emitted.
    #[must_use]
    pub fn is_stopped(&self) -> bool {
        self.stopped
    }

    /// Emit `TooLarge` once and latch `stopped`.
    fn trip_hard_cap(&mut self, count: usize) -> Vec<PodWatchUpdate> {
        self.stopped = true;
        vec![PodWatchUpdate::TooLarge {
            count: u32::try_from(count).unwrap_or(u32::MAX),
            limit: self.max_rows,
        }]
    }

    /// Recovery: clear the reconnect flag and the consecutive-error counter.
    fn mark_live(&mut self) {
        self.reconnecting = false;
        self.errors = 0;
    }
}

/// `uid` identity of a delta, when it has one (markers don't).
fn delta_uid(delta: &PodDelta) -> Option<&str> {
    match delta {
        PodDelta::Upsert(u) => Some(u.uid.as_str()),
        PodDelta::Delete(k) => Some(k.uid.as_str()),
        PodDelta::ResyncStart | PodDelta::ResyncDone => None,
    }
}

/// Pure batcher between the watch loop and the 50 ms IPC tick.
#[derive(Debug)]
pub struct DeltaCoalescer {
    max_batch: usize,
    queue: Vec<PodDelta>,
    /// Absolute position of `queue[0]` (advances on every drain).
    base: usize,
    /// uid → absolute position of its queued delta in the **current** segment
    /// (cleared at each marker; drained entries are pruned) — O(1) dedupe
    /// instead of a back-scan (security-review LOW-2).
    index: HashMap<String, usize>,
}

impl DeltaCoalescer {
    #[must_use]
    pub fn new(max_batch: usize) -> Self {
        Self {
            max_batch,
            queue: Vec::new(),
            base: 0,
            index: HashMap::new(),
        }
    }

    /// Queue one delta. Between two markers (`ResyncStart`/`ResyncDone`) a
    /// later `Upsert`/`Delete` for the same `uid` replaces the earlier one in
    /// place (first-seen position, last value). Markers are never merged or
    /// reordered and deltas never move across a marker.
    ///
    /// Memory: bounded by distinct uids in the segment (≤ `HARD_MAX_ROWS`) —
    /// dedupe collapses churn to one entry per uid.
    pub fn push(&mut self, delta: PodDelta) {
        let Some(uid) = delta_uid(&delta).map(str::to_owned) else {
            // Marker: segment boundary — nothing before it may be merged.
            self.index.clear();
            self.queue.push(delta);
            return;
        };
        if let Some(slot) = self
            .index
            .get(&uid)
            .and_then(|abs| abs.checked_sub(self.base))
            .and_then(|i| self.queue.get_mut(i))
        {
            *slot = delta;
            return;
        }
        let abs = self.base.wrapping_add(self.queue.len());
        self.queue.push(delta);
        self.index.insert(uid, abs);
    }

    #[must_use]
    pub fn is_empty(&self) -> bool {
        self.queue.is_empty()
    }

    /// Drain at most `max_batch` deltas in queue order (`[]` when empty).
    pub fn drain_batch(&mut self) -> Vec<PodDelta> {
        let n = self.queue.len().min(self.max_batch);
        let drained: Vec<PodDelta> = self.queue.drain(..n).collect();
        // Prune index entries that pointed at drained deltas (keeps the index
        // bounded by what is still queued on long-lived streams).
        for (offset, delta) in drained.iter().enumerate() {
            if let Some(uid) = delta_uid(delta) {
                let abs = self.base.wrapping_add(offset);
                if self.index.get(uid) == Some(&abs) {
                    self.index.remove(uid);
                }
            }
        }
        self.base = self.base.wrapping_add(n);
        drained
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
    if let Some(remaining) = probe.remaining {
        let total = u64::from(probe.returned).saturating_add(remaining);
        return if total > u64::from(threshold) {
            SizeGate::TooLarge {
                count: u32::try_from(total).unwrap_or(u32::MAX),
            }
        } else {
            SizeGate::Within
        };
    }
    // No `remainingItemCount` (selectors, or pre-1.15 apiserver): decide from
    // the page alone.
    if probe.returned > threshold {
        return SizeGate::TooLarge {
            count: probe.returned,
        };
    }
    if probe.has_continue {
        return SizeGate::Undetermined;
    }
    SizeGate::Within
}

/// Validate a label/field selector coming from IPC: non-blank, ≤
/// [`MAX_SELECTOR_LEN`] bytes, no ASCII control characters.
/// `field` names the argument in the message (D7); the raw value is never echoed.
///
/// # Errors
/// [`K8xError::IpcValidation`] naming `field`.
pub fn validate_selector(field: &str, value: &str) -> Result<(), K8xError> {
    let valid =
        !value.trim().is_empty() && value.len() <= MAX_SELECTOR_LEN && !value.chars().any(char::is_control);
    if valid {
        Ok(())
    } else {
        Err(K8xError::IpcValidation(format!(
            "`{field}`: invalid selector — must be non-blank, at most {MAX_SELECTOR_LEN} bytes, \
             and contain no control characters"
        )))
    }
}

/// Selector-aware error hint (UXR-29 #6): a 400 `BadRequest` from list/watch
/// with selectors means the apiserver rejected the label/field selector —
/// replace the generic hint with an actionable, body-free one that contains
/// the word "selector". Every other error is returned unchanged.
#[must_use]
pub fn refine_selector_error(err: K8xError) -> K8xError {
    match err {
        K8xError::K8s {
            code,
            reason,
            hint: _generic,
        } if reason == "BadRequest" => K8xError::K8s {
            code,
            reason,
            hint: SELECTOR_HINT.to_owned(),
        },
        other => other,
    }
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

/// One cheap `list_metadata` page → [`ListProbe`] (selectors pushed down;
/// errors go through `map_kube_error` + [`refine_selector_error`] — never
/// echo the response body).
async fn probe_list_size(
    pods: &Api<Pod>,
    req: &ListRequest,
    limit: u32,
    ns: Option<&str>,
) -> Result<ListProbe, K8xError> {
    let mut lp = ListParams::default().limit(limit);
    if let Some(sel) = &req.label_selector {
        lp = lp.labels(sel);
    }
    if let Some(sel) = &req.field_selector {
        lp = lp.fields(sel);
    }
    let list = tokio::time::timeout(PROBE_TIMEOUT, pods.list_metadata(&lp))
        .await
        .map_err(|_elapsed| probe_timeout_error())?
        .map_err(|e| refine_selector_error(map_kube_error(&e, "list", "pods", ns)))?;
    Ok(ListProbe {
        returned: u32::try_from(list.items.len()).unwrap_or(u32::MAX),
        remaining: list
            .metadata
            .remaining_item_count
            .and_then(|r| u64::try_from(r).ok()),
        has_continue: list.metadata.continue_.as_deref().is_some_and(|c| !c.is_empty()),
    })
}

/// Static, body-free error for a probe that exceeded [`PROBE_TIMEOUT`].
fn probe_timeout_error() -> K8xError {
    K8xError::K8s {
        code: k8x_core::K8sErrorCode::Unknown,
        reason: "timeout".to_owned(),
        hint: format!(
            "no response from the API server within {}s — check VPN/proxy, cluster health, or a pending exec-plugin login, then Refresh",
            PROBE_TIMEOUT.as_secs()
        ),
    }
}

/// Probe unless the receiver goes away first (`Ok(None)` → stop cleanly):
/// a cap-rejected or unwatched subscription must not keep a request open
/// (security-review HIGH-1).
async fn probe_unless_closed(
    pods: &Api<Pod>,
    req: &ListRequest,
    limit: u32,
    ns: Option<&str>,
    out: &tokio::sync::mpsc::Sender<PodWatchUpdate>,
) -> Result<Option<ListProbe>, K8xError> {
    tokio::select! {
        () = out.closed() => Ok(None),
        probe = probe_list_size(pods, req, limit, ns) => probe.map(Some),
    }
}

/// CS-06b-2a: [`watch_pod_table`] with opt-in labels — identical contract,
/// except that with `include_labels` the feed's state machine is
/// [`PodTableSync::with_labels`] (every upsert carries `labels`).
/// `watch_pod_table(c, r, o, out)` ≡ `watch_pod_table_with(c, r, o, false, out)`.
///
/// # Errors
/// Same as [`watch_pod_table`].
pub async fn watch_pod_table_with(
    conn: &ClusterConnection,
    req: &ListRequest,
    opts: PodWatchOptions,
    include_labels: bool,
    out: tokio::sync::mpsc::Sender<PodWatchUpdate>,
) -> Result<(), K8xError> {
    let client = conn.client().clone(); // Client is a cheap Arc clone
    let effective_ns: Option<String> = if req.all_namespaces {
        None
    } else {
        Some(
            req.namespace
                .clone()
                .unwrap_or_else(|| conn.default_namespace().to_owned()),
        )
    };

    // Validate every IPC-originated argument BEFORE any request (threat model:
    // kube-core does not percent-encode the namespace path segment — CS-05 M1).
    if let Some(ns) = &effective_ns {
        validate_namespace(ns)?;
    }
    if let Some(sel) = &req.label_selector {
        validate_selector("label_selector", sel)?;
    }
    if let Some(sel) = &req.field_selector {
        validate_selector("field_selector", sel)?;
    }

    let pods: Api<Pod> = match &effective_ns {
        Some(ns) => Api::namespaced(client, ns),
        None => Api::all(client),
    };

    // Size gate (UXR-10) unless the user chose "Load anyway" — the hard cap
    // in PodTableSync still applies then.
    if !opts.allow_large {
        let Some(first) = probe_unless_closed(&pods, req, 1, effective_ns.as_deref(), &out).await? else {
            return Ok(());
        };
        let mut gate = size_gate(&first, opts.threshold);
        if gate == SizeGate::Undetermined {
            // No remainingItemCount (selectors) and more pages: one re-probe
            // big enough to decide either way (design.md §watch_pod_table).
            let Some(second) = probe_unless_closed(
                &pods,
                req,
                opts.threshold.saturating_add(1),
                effective_ns.as_deref(),
                &out,
            )
            .await?
            else {
                return Ok(());
            };
            gate = size_gate(&second, opts.threshold);
        }
        if let SizeGate::TooLarge { count } = gate {
            // Not an error: inform the UI, then end the feed cleanly.
            let _ = out
                .send(PodWatchUpdate::TooLarge {
                    count,
                    limit: opts.threshold,
                })
                .await;
            return Ok(());
        }
    }

    // Relist-on-410/reconnect/backoff live inside kube_runtime — never
    // hand-roll a watch loop here (ADR-003).
    let cfg = watcher::Config {
        label_selector: req.label_selector.clone(),
        field_selector: req.field_selector.clone(),
        ..Default::default()
    };
    let mut stream = Box::pin(watcher(pods, cfg).default_backoff());
    let mut sync = if include_labels {
        PodTableSync::with_labels(HARD_MAX_ROWS)
    } else {
        PodTableSync::new(HARD_MAX_ROWS)
    };

    loop {
        tokio::select! {
            // Receiver gone → stop cleanly and promptly (no task leak).
            () = out.closed() => return Ok(()),
            item = stream.next() => match item {
                // Stream ended (backoff gave up or watcher closed; defensive).
                None => return Ok(()),
                Some(Ok(ev)) => {
                    for update in sync.on_event(&ev, Timestamp::now()) {
                        let terminal = matches!(update, PodWatchUpdate::TooLarge { .. });
                        // Bounded channel + send().await = backpressure;
                        // Err → receiver dropped → clean stop.
                        if out.send(update).await.is_err() {
                            return Ok(());
                        }
                        if terminal {
                            return Ok(());
                        }
                    }
                }
                Some(Err(err)) => {
                    if let Some(fatal) = fatal_watch_error(&err, effective_ns.as_deref()) {
                        return Err(refine_selector_error(fatal));
                    }
                    // Transient: kube-runtime backs off and retries; surface
                    // the attempt count so the UI can show "Reconnecting…".
                    for update in sync.on_transient_error() {
                        if out.send(update).await.is_err() {
                            return Ok(());
                        }
                    }
                }
            },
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
    watch_pod_table_with(conn, req, opts, false, out).await
}
