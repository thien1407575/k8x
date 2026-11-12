//! Kubernetes Events of one pod for the Inspector (CS-08b-1, Zone B).
//!
//! Read-only `list` of core/v1 `Event`s whose `involvedObject` is the pod,
//! through the existing [`ClusterConnection`] client (no custom auth,
//! DECISIONS #29), reduced to a **bounded, sanitized** wire DTO
//! ([`ResourceEvents`]). Event objects are **untrusted cluster data**.
//!
//! Contract (openspec/changes/cs-08b-inspector-events/design.md §Rust —
//! frozen; acceptance tests `crates/k8x-kube/tests/pod_events.rs`):
//!
//! - [`sanitize_event_text`]: zero-width / invisible format chars (U+00AD,
//!   U+180E, U+200B–U+200D, U+2060–U+2064, U+FEFF) → U+FFFD; line/paragraph
//!   separators U+2028/U+2029 → space; then URL userinfo masked
//!   (`scheme://user:pass@host` → `scheme://***@host`, same rule as
//!   `describe` review M1); then [`crate::describe::sanitize_text`] with
//!   `max_bytes` (control/bidi → U+FFFD, `\n\r\t` → space, cap + marker).
//! - [`events_of`] (pure):
//!   - keeps only items whose `involvedObject.kind == "Pod"`,
//!     `involvedObject.name == pod` and `involvedObject.namespace` is absent
//!     or equal to `namespace` (defence in depth: the server-side field
//!     selector is not trusted);
//!   - per item: `type` `"Normal"`/`"Warning"` → [`KubeEventType`], anything
//!     else (incl. absent) → `Other`; `reason` ([`MAX_EVENT_REASON_BYTES`]),
//!     `message` ([`MAX_EVENT_MESSAGE_BYTES`]), `source`
//!     ([`MAX_EVENT_SOURCE_BYTES`]) and `fieldPath` ([`MAX_FIELD_PATH_BYTES`])
//!     through [`sanitize_event_text`]; empty strings → `None`;
//!   - `source` = `source.component` (+ `", " + source.host` when set);
//!     when `source.component` is absent/empty: `reportingComponent`
//!     (+ `", " + reportingInstance` when set); neither → `None`;
//!   - `count` = `series.count` when `series` is set, else `count`; absent or
//!     `< 1` → `1`; clamped into `u32`;
//!   - `last_seen` (as a `Timestamp`) = `series.lastObservedTime` →
//!     `lastTimestamp` → `eventTime` → `firstTimestamp` →
//!     `metadata.creationTimestamp` (first present wins);
//!     `first_seen` = `firstTimestamp` → `eventTime` →
//!     `metadata.creationTimestamp`. Wire strings = `jiff` Display (`…Z`);
//!   - `age_secs` = `now − last_seen` in whole seconds, negative → `0`,
//!     saturating at `u32::MAX`; `first_age_secs` likewise from `first_seen`;
//!     `None` when the timestamp is absent;
//!   - order: **newest first** by `last_seen` (compared as timestamps, not
//!     strings); items without `last_seen` last; ties keep server order
//!     (stable sort); then the first [`MAX_EVENTS`] are kept;
//!   - `truncated` = more than [`MAX_EVENTS`] items matched **or**
//!     `metadata.continue` is non-empty **or** `metadata.remainingItemCount`
//!     is `> 0` (the server had more than [`MAX_EVENTS_FETCH`]).
//! - [`pod_events`]: names validated BEFORE any request (namespace =
//!   DNS-1123 label, pod = DNS-1123 subdomain — this is also what keeps `,`
//!   and `=` out of the field selector) → [`K8xError::IpcValidation`] whose
//!   message starts with the field name (`namespace` / `pod`); then ONE
//!   `GET /api/v1/namespaces/<ns>/events?fieldSelector=involvedObject.kind=Pod,involvedObject.name=<pod>&limit=<MAX_EVENTS_FETCH>`
//!   built with `kube::core::Request::list` and sent with
//!   `Client::request_stream` — **never** `Api::list` / `Client::request`
//!   (kube logs the raw body at `warn` on a decode error). The body is read
//!   with a hard cap (`take(MAX_EVENTS_LIST_BYTES + 1)`) and decoded with
//!   `k8s_openapi::serde_json` into `k8s_openapi::List<Event>`.
//!   One `tokio::time::timeout(timeout, …)` bounds send **and** body read.
//!   Errors (all static — never server text, never `Status.message`):
//!   elapsed → `K8s { Unknown, "timeout", hint }`; body over cap →
//!   `K8s { Unknown, "response too large", hint }`; body read I/O error or
//!   undecodable body → `K8s { Unknown, "invalid events response", hint }`;
//!   API/transport errors → `map_kube_error(err, "list", "events",
//!   Some(namespace))`.
//!
//! Nothing here logs; nothing here writes; no Secret is ever read.

use std::time::Duration;

use k8s_openapi::List;
use k8s_openapi::api::core::v1::Event;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use serde::Serialize;

use crate::client::ClusterConnection;

/// Bound for send + body read of [`pod_events`].
pub const EVENTS_TIMEOUT: Duration = Duration::from_secs(10);
/// `limit` query parameter of the events list.
pub const MAX_EVENTS_FETCH: u32 = 500;
/// Hard cap on the events list body (bytes).
pub const MAX_EVENTS_LIST_BYTES: usize = 2 * 1024 * 1024;
/// Max events returned (newest first).
pub const MAX_EVENTS: usize = 100;

/// Byte caps applied by [`sanitize_event_text`] (before the marker).
pub const MAX_EVENT_REASON_BYTES: usize = 128;
pub const MAX_EVENT_MESSAGE_BYTES: usize = 1024;
pub const MAX_EVENT_SOURCE_BYTES: usize = 512;
pub const MAX_FIELD_PATH_BYTES: usize = 253;

/// Event type. Wire: `"Normal" | "Warning" | "Other"` (kube vocabulary).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, specta::Type)]
pub enum KubeEventType {
    Normal,
    Warning,
    /// Any other / absent `type` (raw value dropped).
    Other,
}

/// One event of the involved object (sanitized, bounded).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct KubeEvent {
    #[serde(rename = "type")]
    pub type_: KubeEventType,
    /// [`MAX_EVENT_REASON_BYTES`].
    pub reason: Option<String>,
    /// Untrusted; [`MAX_EVENT_MESSAGE_BYTES`].
    pub message: Option<String>,
    /// `series.count` / `count`, at least 1.
    pub count: u32,
    /// kubectl "From": `component, host` (or reporting component/instance).
    pub source: Option<String>,
    /// `involvedObject.fieldPath` (e.g. `spec.containers{api}`).
    pub field_path: Option<String>,
    pub first_seen: Option<String>,
    pub last_seen: Option<String>,
    /// Seconds since `last_seen` at fetch time.
    pub age_secs: Option<u32>,
    /// Seconds since `first_seen` at fetch time.
    pub first_age_secs: Option<u32>,
}

/// Wire payload of `resource_events`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ResourceEvents {
    /// Newest first, ≤ [`MAX_EVENTS`].
    pub events: Vec<KubeEvent>,
    /// More events existed than are returned (cap or server pagination).
    pub truncated: bool,
}

/// Sanitize one untrusted event string for display (module contract).
#[must_use]
pub fn sanitize_event_text(s: &str, max_bytes: usize) -> String {
    // CS-08b-1 STUB — implementer: module contract.
    let _ = max_bytes;
    s.to_owned()
}

/// Pure reduction of an events list to [`ResourceEvents`] (module contract).
#[must_use]
pub fn events_of(list: &List<Event>, namespace: &str, pod: &str, now: Timestamp) -> ResourceEvents {
    // CS-08b-1 STUB — implementer: module contract.
    let _ = (list, namespace, pod, now);
    ResourceEvents {
        events: Vec::new(),
        truncated: false,
    }
}

/// List the events of one pod, bounded by `timeout` (module contract).
///
/// # Errors
/// [`K8xError::IpcValidation`] for invalid names (before any request);
/// `K8s { Unknown, "timeout" | "response too large" | "invalid events
/// response" }`; mapped API/transport errors (no body).
pub async fn pod_events(
    conn: &ClusterConnection,
    namespace: &str,
    pod: &str,
    timeout: Duration,
) -> Result<ResourceEvents, K8xError> {
    // CS-08b-1 STUB — implementer: module contract.
    let _ = (conn, namespace, pod, timeout);
    Err(K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "not implemented".to_owned(),
        hint: "CS-08b-1 stub".to_owned(),
    })
}
