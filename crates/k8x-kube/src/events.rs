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
//!   `Client::request_stream`: 2xx bodies are read with a hard byte cap and
//!   decoded with element caps; 4xx/5xx bodies are read by kube-client
//!   (`handle_api_errors`) before we see them — bounded only by the call
//!   timeout, and logged by kube at `debug`. The body is read with a hard
//!   cap (`take(MAX_EVENTS_LIST_BYTES + 1)`) and decoded with
//!   `k8s_openapi::serde_json` into a narrow, item-capped wire shape that is
//!   rebuilt as `k8s_openapi::List<Event>`.
//!   One `tokio::time::timeout(timeout, …)` bounds send **and** body read.
//!   Errors (all static — never server text, never `Status.message`):
//!   elapsed → `K8s { Unknown, "timeout", hint }`; body over cap →
//!   `K8s { Unknown, "response too large", hint }`; body read I/O error or
//!   undecodable body → `K8s { Unknown, "invalid events response", hint }`;
//!   API/transport errors → `map_kube_error(err, "list", "events",
//!   Some(namespace))`.
//!
//! k8x never logs or writes here, and no Secret is ever read; kube-client
//! may log error bodies (see the `request_stream` path above).

use std::time::Duration;

use futures::AsyncReadExt as _;
use k8s_openapi::List;
use k8s_openapi::api::core::v1::{Event, EventSeries, EventSource, ObjectReference};
use k8s_openapi::apimachinery::pkg::apis::meta::v1::{ListMeta, MicroTime, ObjectMeta, Time};
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::ListParams;
use kube::core::Request;
use serde::Serialize;
use serde::de::{self, Deserialize, Deserializer, IgnoredAny, MapAccess, SeqAccess, Visitor};

use crate::client::ClusterConnection;
use crate::describe::{mask_url_userinfo, sanitize_text};
use crate::error::map_kube_error;
use crate::logs::{is_dns1123_label, is_dns1123_subdomain};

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
    // 1) Neutralize invisible / zero-width format chars and line/paragraph
    //    separators first, so they cannot hide content from the later passes
    //    (`describe::sanitize_text` does not cover these — ruling Q8 deferred).
    let mut pre = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\u{00AD}' | '\u{180E}' | '\u{200B}'..='\u{200D}' | '\u{2060}'..='\u{2064}' | '\u{FEFF}' => {
                pre.push('\u{FFFD}');
            }
            '\u{2028}' | '\u{2029}' => pre.push(' '),
            c => pre.push(c),
        }
    }
    // 2) Mask URL userinfo (`scheme://user:pass@host` → `scheme://***@host`).
    let masked = mask_url_userinfo(&pre);
    // 3) Control/bidi → U+FFFD, `\n\r\t` → space, byte cap + truncation marker.
    sanitize_text(&masked, max_bytes)
}

/// Pure reduction of an events list to [`ResourceEvents`] (module contract).
#[must_use]
pub fn events_of(list: &List<Event>, namespace: &str, pod: &str, now: Timestamp) -> ResourceEvents {
    // (last_seen timestamp, reduced event) — the timestamp is kept separately
    // so ordering compares real timestamps, not their wire strings (MicroTime
    // carries fractional seconds).
    let mut matched: Vec<(Option<Timestamp>, KubeEvent)> = Vec::new();
    for item in &list.items {
        // Defence in depth: the server-side field selector is not trusted.
        let obj = &item.involved_object;
        if obj.kind.as_deref() != Some("Pod") || obj.name.as_deref() != Some(pod) {
            continue;
        }
        if obj.namespace.as_deref().is_some_and(|ns| ns != namespace) {
            continue;
        }

        let type_ = match item.type_.as_deref() {
            Some("Normal") => KubeEventType::Normal,
            Some("Warning") => KubeEventType::Warning,
            _ => KubeEventType::Other,
        };

        // `series.count` when a series is present, else `count`; absent/<1 → 1.
        let count_raw = match &item.series {
            Some(series) => series.count,
            None => item.count,
        };
        let count = count_raw.filter(|&c| c >= 1).map(|c| c as u32).unwrap_or(1);

        let last_seen = item
            .series
            .as_ref()
            .and_then(|s| s.last_observed_time.as_ref())
            .map(|t| t.0)
            .or(item.last_timestamp.as_ref().map(|t| t.0))
            .or(item.event_time.as_ref().map(|t| t.0))
            .or(item.first_timestamp.as_ref().map(|t| t.0))
            .or(item.metadata.creation_timestamp.as_ref().map(|t| t.0));
        let first_seen = item
            .first_timestamp
            .as_ref()
            .map(|t| t.0)
            .or(item.event_time.as_ref().map(|t| t.0))
            .or(item.metadata.creation_timestamp.as_ref().map(|t| t.0));

        matched.push((
            last_seen,
            KubeEvent {
                type_,
                reason: sanitized_opt(item.reason.as_deref(), MAX_EVENT_REASON_BYTES),
                message: sanitized_opt(item.message.as_deref(), MAX_EVENT_MESSAGE_BYTES),
                count,
                source: source_of(item),
                field_path: sanitized_opt(obj.field_path.as_deref(), MAX_FIELD_PATH_BYTES),
                first_seen: first_seen.map(|t| t.to_string()),
                last_seen: last_seen.map(|t| t.to_string()),
                age_secs: age_secs(now, last_seen),
                first_age_secs: age_secs(now, first_seen),
            },
        ));
    }

    let matched_count = matched.len();
    // Newest first by timestamp; items without a timestamp last; stable so
    // ties keep server order.
    matched.sort_by(|a, b| match (a.0, b.0) {
        (Some(x), Some(y)) => y.cmp(&x),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    });

    let truncated = matched_count > MAX_EVENTS
        || list.metadata.continue_.as_deref().is_some_and(|c| !c.is_empty())
        || list.metadata.remaining_item_count.is_some_and(|n| n > 0);
    let events = matched.into_iter().take(MAX_EVENTS).map(|(_, e)| e).collect();
    ResourceEvents { events, truncated }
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
    // Validate BEFORE any request (0-request guarantee). A valid DNS-1123 name
    // cannot contain `,`/`=`, so the field selector cannot be injected.
    if !is_dns1123_label(namespace) {
        return Err(invalid_name(
            "namespace",
            namespace,
            "a DNS-1123 label (lowercase letters/digits or '-', start/end alphanumeric, max 63 chars)",
        ));
    }
    if !is_dns1123_subdomain(pod) {
        return Err(invalid_name(
            "pod",
            pod,
            "a DNS-1123 subdomain (lowercase letters/digits, '-' or '.', labels start/end alphanumeric, max 253 chars)",
        ));
    }

    let path = format!("/api/v1/namespaces/{namespace}/events");
    let selector = format!("involvedObject.kind=Pod,involvedObject.name={pod}");
    let params = ListParams::default().fields(&selector).limit(MAX_EVENTS_FETCH);
    let req = Request::new(path)
        .list(&params)
        .map_err(|_| invalid_events_response())?;

    // ONE timeout bounds send AND body read. The body goes through
    // `request_stream`: 2xx bodies are read with a hard byte cap and decoded
    // with element caps; 4xx/5xx bodies are read by kube-client
    // (`handle_api_errors`) before we see them — bounded only by the call
    // timeout, and logged by kube at `debug`. k8x never traces bodies;
    // kube-client may (see above).
    let work = async {
        let reader = conn
            .client()
            .request_stream(req)
            .await
            .map_err(|e| map_kube_error(&e, "list", "events", Some(namespace)))?;
        let mut reader = std::pin::pin!(reader);
        let mut body = Vec::new();
        // cap + 1: one byte over the cap proves the body is too large without
        // reading it all.
        reader
            .as_mut()
            .take((MAX_EVENTS_LIST_BYTES + 1) as u64)
            .read_to_end(&mut body)
            .await
            .map_err(|_| invalid_events_response())?;
        if body.len() > MAX_EVENTS_LIST_BYTES {
            return Err(too_large_response());
        }
        // Bounded decode: `items` is capped DURING deserialization into
        // narrow structs (no unbounded `Vec` from an untrusted body); a wrong
        // `kind`/`apiVersion` or any malformed shape is a static error.
        let raw: RawEventList =
            k8s_openapi::serde_json::from_slice(&body).map_err(|_| invalid_events_response())?;
        let list = List {
            metadata: raw.metadata,
            items: raw.items.into_iter().map(Event::from).collect(),
        };
        let mut result = events_of(&list, namespace, pod, Timestamp::now());
        // Items dropped by the fetch cap also mean "more exist".
        result.truncated |= raw.overflow;
        Ok(result)
    };
    tokio::time::timeout(timeout, work)
        .await
        .map_err(|_| timeout_error())?
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/// Sanitize an optional string; empty (before or after sanitizing) → `None`.
fn sanitized_opt(s: Option<&str>, max_bytes: usize) -> Option<String> {
    let out = sanitize_event_text(s?, max_bytes);
    if out.is_empty() { None } else { Some(out) }
}

/// kubectl "From": `component[, host]`, falling back to
/// `reportingComponent[, reportingInstance]`. Joined THEN sanitized/capped
/// (module contract); neither present → `None`.
fn source_of(item: &Event) -> Option<String> {
    let component = item
        .source
        .as_ref()
        .and_then(|s| s.component.as_deref())
        .filter(|s| !s.is_empty());
    let host = item
        .source
        .as_ref()
        .and_then(|s| s.host.as_deref())
        .filter(|s| !s.is_empty());
    let raw = if let Some(comp) = component {
        Some(match host {
            Some(h) => format!("{comp}, {h}"),
            None => comp.to_owned(),
        })
    } else {
        let rc = item.reporting_component.as_deref().filter(|s| !s.is_empty());
        let ri = item.reporting_instance.as_deref().filter(|s| !s.is_empty());
        rc.map(|c| match ri {
            Some(i) => format!("{c}, {i}"),
            None => c.to_owned(),
        })
    };
    raw.map(|s| sanitize_event_text(&s, MAX_EVENT_SOURCE_BYTES))
        .filter(|s| !s.is_empty())
}

/// Whole seconds since `ts` at `now`; negative (clock skew) → 0, saturating at
/// `u32::MAX`; `None` when the timestamp is absent.
fn age_secs(now: Timestamp, ts: Option<Timestamp>) -> Option<u32> {
    let ts = ts?;
    let diff = now
        .as_second()
        .saturating_sub(ts.as_second())
        .clamp(0, i64::from(u32::MAX));
    Some(diff as u32)
}

/// Validation error naming the field first; echoes only an escaped, capped
/// preview of the caller's own input (never cluster data).
fn invalid_name(field: &str, value: &str, rule: &str) -> K8xError {
    let preview: String = value.chars().take(64).flat_map(char::escape_default).collect();
    K8xError::IpcValidation(format!("{field} \"{preview}\" is invalid: must be {rule}"))
}

/// Static error: send + body read exceeded the timeout (never server text).
fn timeout_error() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "timeout".to_owned(),
        hint: "listing events timed out — check cluster connectivity and retry".to_owned(),
    }
}

/// Static error: the body exceeded the hard byte cap (never server text).
fn too_large_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "response too large".to_owned(),
        hint: "the events list exceeded the size limit — retry; if it persists, the namespace may have too many events"
            .to_owned(),
    }
}

/// Static error: I/O failure or an undecodable / wrong-`kind` body (never
/// quotes server bytes — CS-18a L1).
fn invalid_events_response() -> K8xError {
    K8xError::K8s {
        code: K8sErrorCode::Unknown,
        reason: "invalid events response".to_owned(),
        hint: "the API server returned a response that could not be decoded as an events list — retry; if it persists, check the server URL"
            .to_owned(),
    }
}

// ---------------------------------------------------------------------------
// Bounded wire decode — `items` is capped DURING deserialization into narrow
// structs (no unbounded `Vec` from an untrusted body). This is the bounded
// counterpart of `from_slice::<List<Event>>`; the frozen [`events_of`] still
// receives a plain `List<Event>` built from the capped items.
// ---------------------------------------------------------------------------

/// Narrow wire shape of a core/v1 `EventList`. `kind`/`apiVersion` are optional
/// but, when present, must be `EventList`/`v1` (mirrors `k8s_openapi::List`);
/// unknown fields are skipped with [`IgnoredAny`].
struct RawEventList {
    metadata: ListMeta,
    items: Vec<RawEvent>,
    overflow: bool,
}

impl<'de> Deserialize<'de> for RawEventList {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_map(RawEventListVisitor)
    }
}

struct RawEventListVisitor;

impl<'de> Visitor<'de> for RawEventListVisitor {
    type Value = RawEventList;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("a core/v1 EventList object")
    }

    fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
    where
        A: MapAccess<'de>,
    {
        let mut metadata: Option<ListMeta> = None;
        let mut items: Option<BoundedEvents> = None;
        while let Some(key) = map.next_key::<String>()? {
            match key.as_str() {
                "apiVersion" => {
                    let v: String = map.next_value()?;
                    if v != "v1" {
                        return Err(de::Error::invalid_value(de::Unexpected::Str(&v), &"v1"));
                    }
                }
                "kind" => {
                    let v: String = map.next_value()?;
                    if v != "EventList" {
                        return Err(de::Error::invalid_value(de::Unexpected::Str(&v), &"EventList"));
                    }
                }
                "metadata" => metadata = Some(map.next_value()?),
                "items" => items = Some(map.next_value()?),
                _ => {
                    map.next_value::<IgnoredAny>()?;
                }
            }
        }
        let bounded = items.unwrap_or_default();
        Ok(RawEventList {
            metadata: metadata.unwrap_or_default(),
            items: bounded.items,
            overflow: bounded.overflow,
        })
    }
}

/// The `items` array, capped at [`MAX_EVENTS_FETCH`] while deserializing:
/// elements beyond the cap are drained with [`IgnoredAny`] (no allocation) and
/// flagged as `overflow`.
#[derive(Default)]
struct BoundedEvents {
    items: Vec<RawEvent>,
    overflow: bool,
}

impl<'de> Deserialize<'de> for BoundedEvents {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        deserializer.deserialize_seq(BoundedEventsVisitor)
    }
}

struct BoundedEventsVisitor;

impl<'de> Visitor<'de> for BoundedEventsVisitor {
    type Value = BoundedEvents;

    fn expecting(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "an array of at most {MAX_EVENTS_FETCH} events")
    }

    fn visit_seq<A>(self, mut seq: A) -> Result<Self::Value, A::Error>
    where
        A: SeqAccess<'de>,
    {
        let cap = MAX_EVENTS_FETCH as usize;
        let mut items = Vec::new();
        let mut overflow = false;
        loop {
            if items.len() >= cap {
                // Overflow only when an element actually exists beyond the cap
                // (exactly `cap` elements is a full, non-truncated collection).
                if seq.next_element::<IgnoredAny>()?.is_some() {
                    overflow = true;
                    while seq.next_element::<IgnoredAny>()?.is_some() {}
                }
                break;
            }
            match seq.next_element::<RawEvent>()? {
                Some(item) => items.push(item),
                None => break,
            }
        }
        Ok(BoundedEvents { items, overflow })
    }
}

/// Narrow wire shape of one core/v1 `Event` (CS-H1 item 2): ONLY the fields
/// [`events_of`] reads are decoded. Every other field (`action`, `related`,
/// the rest of `metadata`, `involvedObject.uid`/`apiVersion`/`resourceVersion`,
/// …) is unknown to the derived `Deserialize` and drained with `IgnoredAny`,
/// so a mistyped or huge unread field can neither fail the document nor
/// allocate. A READ field that is mistyped still fails (→ `invalid events
/// response`), exactly as the full `Event` decode did. `series`/`source` reuse
/// the k8s_openapi types because every one of their fields is read.
#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawEvent {
    metadata: RawEventMeta,
    involved_object: RawObjectRef,
    #[serde(rename = "type")]
    type_: Option<String>,
    reason: Option<String>,
    message: Option<String>,
    count: Option<i32>,
    series: Option<EventSeries>,
    first_timestamp: Option<Time>,
    last_timestamp: Option<Time>,
    event_time: Option<MicroTime>,
    source: Option<EventSource>,
    reporting_component: Option<String>,
    reporting_instance: Option<String>,
}

/// `metadata` subset: only `creationTimestamp` is read.
#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawEventMeta {
    creation_timestamp: Option<Time>,
}

/// `involvedObject` subset: only `kind`/`name`/`namespace`/`fieldPath` are read.
#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawObjectRef {
    kind: Option<String>,
    name: Option<String>,
    namespace: Option<String>,
    field_path: Option<String>,
}

/// Rebuild the minimal `Event` the frozen [`events_of`] consumes: it reads
/// exactly the fields decoded above, everything else stays defaulted.
impl From<RawEvent> for Event {
    fn from(raw: RawEvent) -> Self {
        Event {
            metadata: ObjectMeta {
                creation_timestamp: raw.metadata.creation_timestamp,
                ..Default::default()
            },
            involved_object: ObjectReference {
                kind: raw.involved_object.kind,
                name: raw.involved_object.name,
                namespace: raw.involved_object.namespace,
                field_path: raw.involved_object.field_path,
                ..Default::default()
            },
            type_: raw.type_,
            reason: raw.reason,
            message: raw.message,
            count: raw.count,
            series: raw.series,
            first_timestamp: raw.first_timestamp,
            last_timestamp: raw.last_timestamp,
            event_time: raw.event_time,
            source: raw.source,
            reporting_component: raw.reporting_component,
            reporting_instance: raw.reporting_instance,
            ..Default::default()
        }
    }
}
