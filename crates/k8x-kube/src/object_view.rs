//! CS-21 slice 21-2b — object view + events for the generic inspector panel
//! (Zone B). Contract: `openspec/changes/cs-21-nav-inspector/design.md`
//! ("21-2b Backend"), red tests in `tests/object_view.rs`.
//!
//! Read-only: GET / list only, through the connection's own client.
//!
//! - [`view_object`]: validate the [`ResourceRef`] (zero requests on failure),
//!   ONE capped GET, parse, [`normalize_for_display`] (masks Secrets BEFORE the
//!   text cap; non-object `data` / `stringData` of a masked document are
//!   replaced wholesale), compact JSON. Text over [`MAX_MANIFEST_TEXT_BYTES`]
//!   yields `truncated = true` and an EMPTY `json` (never a byte cut).
//! - [`object_events`]: the `kind` is supplied by the caller (discovery, never
//!   the UI and never by reading the object); it and the name are validated
//!   before they are interpolated into the field selector. The list is
//!   re-filtered locally (the server selector is not trusted), sanitized,
//!   newest first, capped at [`MAX_OBJECT_EVENTS`].
//! - Errors are static; server bodies are never echoed. Nothing here logs.

use std::pin::Pin;
use std::time::Duration;

use http_body::Body as _;
use k8s_openapi::api::core::v1::{EventSeries, EventSource};
use k8s_openapi::apimachinery::pkg::apis::meta::v1::{MicroTime, Time};
use k8s_openapi::jiff::Timestamp;
use k8x_core::echo::escaped_preview;
use k8x_core::{K8sErrorCode, K8xError};
use kube::api::ListParams;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::client::ClusterConnection;
use crate::describe::TRUNCATION_MARKER;
use crate::discovery::{CappedGet, FetchError, fetch_capped, request_timeout, response_too_large};
use crate::error::{MAX_ERROR_BODY_BYTES, map_kube_error};
use crate::events::{
    KubeEvent, KubeEventType, MAX_EVENT_MESSAGE_BYTES, MAX_EVENT_REASON_BYTES, MAX_EVENT_SOURCE_BYTES,
    MAX_EVENTS_FETCH, MAX_EVENTS_LIST_BYTES, MAX_FIELD_PATH_BYTES, ResourceEvents, sanitize_event_text,
};
use crate::manifest::{
    MAX_MANIFEST_RESPONSE_BYTES, MAX_MANIFEST_TEXT_BYTES, MAX_OBJECT_NAME_LEN, ResourceRef, SECRET_MASK,
    normalize_for_display,
};
use crate::sanitize::sanitize_capped;

/// Max events returned by [`object_events`] (newest first).
pub const MAX_OBJECT_EVENTS: usize = 200;
/// Bound for send + body read of [`view_object`] callers.
pub const OBJECT_VIEW_TIMEOUT: Duration = crate::manifest::MANIFEST_TIMEOUT;
/// Bound for send + body read of [`object_events`] callers.
pub const OBJECT_EVENTS_TIMEOUT: Duration = crate::events::EVENTS_TIMEOUT;
/// Longest accepted `kind` (same bound as discovery kinds).
const MAX_KIND_LEN: usize = 63;

/// Wire payload of `resource_object_view`.
#[derive(Clone, PartialEq, Eq, Serialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct ObjectView {
    /// Compact JSON of the normalized object (Secret values masked); empty
    /// when `truncated`.
    pub json: String,
    pub kind: String,
    pub api_version: String,
    /// A Secret document was masked.
    pub masked: bool,
    /// The JSON text exceeded the text cap; `json` is empty.
    pub truncated: bool,
}

impl std::fmt::Debug for ObjectView {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("ObjectView")
            .field("kind", &self.kind)
            .field("api_version", &self.api_version)
            .field("masked", &self.masked)
            .field("truncated", &self.truncated)
            .finish_non_exhaustive()
    }
}

/// GET one object (any GVR) and return it as masked, capped, compact JSON.
///
/// # Errors
/// Validation (zero requests); `map_kube_error(.., "get", <resource>, ns)`;
/// `response too large`; `invalid response`; `timeout`.
pub async fn view_object(
    conn: &ClusterConnection,
    target: &ResourceRef,
    timeout: Duration,
) -> Result<ObjectView, K8xError> {
    target.validate()?;
    let run = async {
        let body = fetch_capped(
            conn.client(),
            &target.collection_path(),
            CappedGet::Get(&target.name),
            None,
            MAX_MANIFEST_RESPONSE_BYTES,
        )
        .await
        .map_err(|e| match e {
            FetchError::Kube(e) => map_kube_error(&e, "get", &target.resource, target.namespace.as_deref()),
            FetchError::TooLarge => response_too_large("object", MAX_MANIFEST_RESPONSE_BYTES),
            FetchError::Read => invalid_response(),
        })?;
        let mut value: Value = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
        // Mask BEFORE the text cap so a huge Secret is not "truncated" and
        // nothing of its values can survive a cut.
        let masked = normalize_for_display(target, &mut value);
        if masked {
            for key in ["data", "stringData"] {
                if let Some(slot) = value.get_mut(key)
                    && !slot.is_object()
                {
                    *slot = Value::String(SECRET_MASK.to_owned());
                }
            }
        }
        let kind = sanitize_bytes(value.get("kind").and_then(Value::as_str).unwrap_or_default());
        let api_version = sanitize_bytes(
            value
                .get("apiVersion")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        );
        let text = serde_json::to_string(&value).map_err(|_| invalid_response())?;
        let truncated = text.len() > MAX_MANIFEST_TEXT_BYTES;
        Ok(ObjectView {
            json: if truncated { String::new() } else { text },
            kind,
            api_version,
            masked,
            truncated,
        })
    };
    tokio::time::timeout(timeout, run)
        .await
        .map_err(|_| request_timeout())?
}

/// List the events of one object of any kind (cluster-scoped included).
///
/// `kind` comes from discovery (gvr -> kind) in the app layer, never from the
/// UI and never by GETting the object; it is still validated here.
///
/// # Errors
/// [`K8xError::IpcValidation`] (zero requests); `map_kube_error(.., "list",
/// "events", ns)`; `response too large`; `invalid response`; `timeout`.
pub async fn object_events(
    conn: &ClusterConnection,
    target: &ResourceRef,
    kind: &str,
    timeout: Duration,
) -> Result<ResourceEvents, K8xError> {
    target.validate()?;
    validate_kind(kind)?;
    // `ResourceRef::validate` already rejects `\`; `,` and `=` would add
    // requirements to the field selector.
    if target.name.contains([',', '=', '\\']) {
        return Err(K8xError::IpcValidation(format!(
            "invalid name \"{}\": must not contain ',' '=' or '\\' to list events",
            escaped_preview(&target.name)
        )));
    }
    let path = match &target.namespace {
        Some(ns) => format!("/api/v1/namespaces/{ns}/events"),
        None => "/api/v1/events".to_owned(),
    };
    let selector = format!("involvedObject.kind={kind},involvedObject.name={}", target.name);
    let params = ListParams::default().fields(&selector).limit(MAX_EVENTS_FETCH);
    let namespace = target.namespace.as_deref();

    let work = async {
        let body = fetch_events_capped(conn.client(), &path, &params, namespace).await?;
        let doc: Value = serde_json::from_slice(&body).map_err(|_| invalid_response())?;
        let Value::Object(mut doc) = doc else {
            return Err(invalid_response());
        };
        if doc.get("kind").is_some_and(|k| k.as_str() != Some("EventList"))
            || doc.get("apiVersion").is_some_and(|v| v.as_str() != Some("v1"))
        {
            return Err(invalid_response());
        }
        let more = doc.get("metadata").is_some_and(|m| {
            m.get("continue")
                .and_then(Value::as_str)
                .is_some_and(|c| !c.is_empty())
                || m.get("remainingItemCount")
                    .and_then(Value::as_i64)
                    .is_some_and(|n| n > 0)
        });
        let items = match doc.remove("items") {
            None | Some(Value::Null) => Vec::new(),
            Some(Value::Array(items)) => items,
            Some(_) => return Err(invalid_response()),
        };
        let overflow = items.len() > MAX_EVENTS_FETCH as usize;
        let mut raw = Vec::with_capacity(items.len().min(MAX_EVENTS_FETCH as usize));
        for item in items.into_iter().take(MAX_EVENTS_FETCH as usize) {
            raw.push(serde_json::from_value::<RawEvent>(item).map_err(|_| invalid_response())?);
        }
        let mut out = reduce_events(raw, namespace, kind, &target.name, Timestamp::now());
        out.truncated |= more || overflow;
        Ok(out)
    };
    tokio::time::timeout(timeout, work)
        .await
        .map_err(|_| request_timeout())?
}

// ---------------------------------------------------------------------------
// Private helpers
// ---------------------------------------------------------------------------

/// `[A-Za-z][A-Za-z0-9]*`, at most [`MAX_KIND_LEN`] bytes.
fn validate_kind(kind: &str) -> Result<(), K8xError> {
    let b = kind.as_bytes();
    let ok = !b.is_empty()
        && b.len() <= MAX_KIND_LEN
        && b[0].is_ascii_alphabetic()
        && b.iter().all(u8::is_ascii_alphanumeric);
    if ok {
        Ok(())
    } else {
        Err(K8xError::IpcValidation(format!(
            "invalid kind \"{}\": must be a plain Kind identifier (letters/digits, max {MAX_KIND_LEN})",
            escaped_preview(kind)
        )))
    }
}

/// Sanitize (control/bidi neutralized) and cap to [`MAX_OBJECT_NAME_LEN`]
/// BYTES (the char cap alone allows 3-byte replacement chars past it).
fn sanitize_bytes(s: &str) -> String {
    let mut out = sanitize_capped(s, MAX_OBJECT_NAME_LEN);
    while out.len() > MAX_OBJECT_NAME_LEN {
        out.pop();
    }
    out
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

/// Narrow wire shape of one core/v1 `Event`: only fields read below. A READ
/// field that is mistyped fails the whole list (`invalid response`).
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawEvent {
    metadata: RawMeta,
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

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawMeta {
    creation_timestamp: Option<Time>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct RawObjectRef {
    kind: Option<String>,
    name: Option<String>,
    namespace: Option<String>,
    field_path: Option<String>,
}

/// Re-filter (server selector not trusted), reduce, order newest first, cap.
fn reduce_events(
    items: Vec<RawEvent>,
    namespace: Option<&str>,
    kind: &str,
    name: &str,
    now: Timestamp,
) -> ResourceEvents {
    let mut matched: Vec<(Option<Timestamp>, KubeEvent)> = Vec::new();
    for item in items {
        let obj = &item.involved_object;
        if obj.kind.as_deref() != Some(kind) || obj.name.as_deref() != Some(name) {
            continue;
        }
        let involved_ns = obj.namespace.as_deref().filter(|s| !s.is_empty());
        let in_scope = match namespace {
            Some(ns) => involved_ns.is_none_or(|n| n == ns),
            None => involved_ns.is_none(),
        };
        if !in_scope {
            continue;
        }
        let type_ = match item.type_.as_deref() {
            Some("Normal") => KubeEventType::Normal,
            Some("Warning") => KubeEventType::Warning,
            _ => KubeEventType::Other,
        };
        let count_raw = match &item.series {
            Some(series) => series.count,
            None => item.count,
        };
        let count = count_raw
            .filter(|&c| c >= 1)
            .map_or(1, |c| u32::try_from(c).unwrap_or(u32::MAX));
        let created = item.metadata.creation_timestamp.as_ref().map(|t| t.0);
        let last_seen = item
            .series
            .as_ref()
            .and_then(|s| s.last_observed_time.as_ref())
            .map(|t| t.0)
            .or(item.last_timestamp.as_ref().map(|t| t.0))
            .or(item.event_time.as_ref().map(|t| t.0))
            .or(item.first_timestamp.as_ref().map(|t| t.0))
            .or(created);
        let first_seen = item
            .first_timestamp
            .as_ref()
            .map(|t| t.0)
            .or(item.event_time.as_ref().map(|t| t.0))
            .or(created);
        matched.push((
            last_seen,
            KubeEvent {
                type_,
                reason: sanitized_opt(item.reason.as_deref(), MAX_EVENT_REASON_BYTES),
                message: sanitized_opt(item.message.as_deref(), MAX_EVENT_MESSAGE_BYTES),
                count,
                source: source_of(&item),
                field_path: sanitized_opt(obj.field_path.as_deref(), MAX_FIELD_PATH_BYTES),
                first_seen: first_seen.map(|t| t.to_string()),
                last_seen: last_seen.map(|t| t.to_string()),
                age_secs: age_secs(now, last_seen),
                first_age_secs: age_secs(now, first_seen),
            },
        ));
    }
    let matched_count = matched.len();
    matched.sort_by(|a, b| match (a.0, b.0) {
        (Some(x), Some(y)) => y.cmp(&x),
        (Some(_), None) => std::cmp::Ordering::Less,
        (None, Some(_)) => std::cmp::Ordering::Greater,
        (None, None) => std::cmp::Ordering::Equal,
    });
    ResourceEvents {
        events: matched
            .into_iter()
            .take(MAX_OBJECT_EVENTS)
            .map(|(_, e)| e)
            .collect(),
        truncated: matched_count > MAX_OBJECT_EVENTS,
    }
}

fn sanitized_opt(s: Option<&str>, max_bytes: usize) -> Option<String> {
    let out = capped_event_text(s?, max_bytes);
    if out.is_empty() { None } else { Some(out) }
}

/// [`sanitize_event_text`] whose result (marker included) never exceeds
/// `max_bytes`: the shared helper appends its marker AFTER the cap, so an
/// over-long result is redone with the marker's width reserved.
fn capped_event_text(s: &str, max_bytes: usize) -> String {
    let out = sanitize_event_text(s, max_bytes);
    if out.len() <= max_bytes {
        return out;
    }
    sanitize_event_text(s, max_bytes.saturating_sub(TRUNCATION_MARKER.len()))
}

fn source_of(item: &RawEvent) -> Option<String> {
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
    raw.map(|s| capped_event_text(&s, MAX_EVENT_SOURCE_BYTES))
        .filter(|s| !s.is_empty())
}

fn age_secs(now: Timestamp, ts: Option<Timestamp>) -> Option<u32> {
    let diff = now
        .as_second()
        .saturating_sub(ts?.as_second())
        .clamp(0, i64::from(u32::MAX));
    u32::try_from(diff).ok()
}

/// One capped events LIST through `Client::send` (frame loop identical to
/// `discovery::fetch_capped`; error `Status` rebuild identical to
/// `manifest::interpret_patch` — `message` always empty, the body contributes
/// only the `reason` token within [`MAX_ERROR_BODY_BYTES`]).
///
/// Why not `fetch_capped`: kube-core 5.0.0 seeds `form_urlencoded::Serializer`
/// with `path?`, so `Request::list` emits a leading `&` before the first query
/// pair (the same artifact `manifest::patch_capped` fixes). The wire contract
/// here pins the EXACT query keys, so the request is built with `Request::list`
/// (kube does the encoding/validation) and that one artifact is dropped before
/// sending. Validated paths contain no `?`, so the first `?` is the delimiter.
async fn fetch_events_capped(
    client: &kube::Client,
    path: &str,
    params: &ListParams,
    namespace: Option<&str>,
) -> Result<Vec<u8>, K8xError> {
    let build_err = |e| map_kube_error(&kube::Error::BuildRequest(e), "list", "events", namespace);
    let mut request = kube::core::Request::new(path).list(params).map_err(build_err)?;
    let uri = request.uri().to_string();
    if let Some((p, q)) = uri.split_once('?')
        && let Some(q) = q.strip_prefix('&')
    {
        let fixed = format!("{p}?{q}");
        match fixed.parse() {
            Ok(uri) => *request.uri_mut() = uri,
            Err(e) => return Err(build_err(kube::core::request::Error::BuildRequest(e.into()))),
        }
    }
    let res = client
        .send(request.map(kube::client::Body::from))
        .await
        .map_err(|e| map_kube_error(&e, "list", "events", namespace))?;
    let status = res.status();
    let is_error = status.is_client_error() || status.is_server_error();
    let http = status.as_u16();
    let cap = if is_error {
        MAX_ERROR_BODY_BYTES
    } else {
        MAX_EVENTS_LIST_BYTES
    };
    let limit = cap.saturating_add(1);
    let mut body = res.into_body();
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
    if is_error {
        // A mid-body failure counts as "over the cap": nothing is used.
        let over = failed || buf.len() > MAX_ERROR_BODY_BYTES;
        let wire = if over {
            None
        } else {
            serde_json::from_slice::<WireStatus>(&buf)
                .ok()
                .filter(|w| matches!(w.code, None | Some(0)) || w.code == Some(http))
        };
        let status = kube::core::Status {
            status: Some(kube::core::response::StatusSummary::Failure),
            code: http,
            message: String::new(),
            metadata: None,
            reason: wire.and_then(|w| w.reason).unwrap_or_default(),
            details: None,
        };
        return Err(map_kube_error(
            &kube::Error::Api(Box::new(status)),
            "list",
            "events",
            namespace,
        ));
    }
    if failed {
        return Err(invalid_response());
    }
    if buf.len() > MAX_EVENTS_LIST_BYTES {
        return Err(response_too_large("events list", MAX_EVENTS_LIST_BYTES));
    }
    Ok(buf)
}

/// Narrow wire shape of an error `Status` body: only `code`/`reason` are read;
/// `message` is never decoded (it can embed object content).
#[derive(Deserialize)]
struct WireStatus {
    #[serde(default)]
    code: Option<u16>,
    #[serde(default)]
    reason: Option<String>,
}
