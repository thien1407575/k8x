//! CS-08b-1 acceptance tests — bounded, sanitized pod Events for the
//! Inspector (openspec/changes/cs-08b-inspector-events/design.md §Rust).
//!
//! No cluster needed: pure fixtures + loopback fake API servers on
//! `std::net` (no new deps). The `e2e_*` test is gated by `K8X_E2E=1`
//! (`just it "-E 'binary(pod_events)'"`).

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8s_openapi::List;
use k8s_openapi::api::core::v1::Event;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::describe::TRUNCATION_MARKER;
use k8x_kube::events::{
    EVENTS_TIMEOUT, KubeEventType, MAX_EVENT_MESSAGE_BYTES, MAX_EVENT_REASON_BYTES, MAX_EVENT_SOURCE_BYTES,
    MAX_EVENTS, MAX_EVENTS_FETCH, MAX_EVENTS_LIST_BYTES, MAX_FIELD_PATH_BYTES, ResourceEvents, events_of,
    pod_events, sanitize_event_text,
};
use serde_json::{Value, json};

const BOUND: Duration = Duration::from_secs(10);
const MARKER: &str = "SECRET-MARKER-CS08B";
const NS: &str = "checkout";
const POD: &str = "checkout-api-6b8d7f5c9-q8f2j";

// --- fixtures ---------------------------------------------------------------

fn now() -> Timestamp {
    "2026-11-13T12:00:00Z".parse().expect("valid now")
}

/// A core/v1 event for `POD` (override fields with `extra`).
fn ev(name: &str, extra: Value) -> Value {
    let mut base = json!({
        "metadata": { "name": name, "namespace": NS, "creationTimestamp": "2026-11-13T11:00:00Z" },
        "involvedObject": { "kind": "Pod", "name": POD, "namespace": NS, "apiVersion": "v1" },
        "type": "Normal",
        "reason": "Pulled",
        "message": "Container image already present on machine",
        "count": 1,
        "firstTimestamp": "2026-11-13T11:50:00Z",
        "lastTimestamp": "2026-11-13T11:50:00Z",
        "source": { "component": "kubelet", "host": "worker-2" }
    });
    if let (Some(b), Some(e)) = (base.as_object_mut(), extra.as_object()) {
        for (k, v) in e {
            b.insert(k.clone(), v.clone());
        }
    }
    base
}

fn list_json(items: Vec<Value>, meta: Value) -> Value {
    json!({ "apiVersion": "v1", "kind": "EventList", "metadata": meta, "items": items })
}

fn list_of(items: Vec<Value>) -> List<Event> {
    serde_json::from_value(list_json(items, json!({}))).expect("valid event list fixture")
}

fn reduce(items: Vec<Value>) -> ResourceEvents {
    events_of(&list_of(items), NS, POD, now())
}

// --- sanitize_event_text ------------------------------------------------------

#[test]
fn sanitize_event_text_neutralises_controls_bidi_and_zero_width() {
    assert_eq!(
        sanitize_event_text("Back-off restarting", 100),
        "Back-off restarting"
    );
    assert_eq!(sanitize_event_text("a\nb\tc", 100), "a b c");
    assert_eq!(sanitize_event_text("x\u{1b}[31my", 100), "x\u{FFFD}[31my");
    assert_eq!(sanitize_event_text("\u{202E}gpj.exe", 100), "\u{FFFD}gpj.exe");
    for zw in [
        '\u{200B}', '\u{200C}', '\u{200D}', '\u{2060}', '\u{2064}', '\u{FEFF}', '\u{00AD}', '\u{180E}',
    ] {
        assert_eq!(
            sanitize_event_text(&format!("ki{zw}ll"), 100),
            "ki\u{FFFD}ll",
            "zero-width U+{:04X} must be visible",
            zw as u32
        );
    }
    assert_eq!(sanitize_event_text("a\u{2028}b\u{2029}c", 100), "a b c");
}

#[test]
fn sanitize_event_text_masks_url_userinfo_and_caps() {
    assert_eq!(
        sanitize_event_text(
            "Failed to pull image \"https://bot:hunter2@registry.example.com/app\"",
            200
        ),
        "Failed to pull image \"https://***@registry.example.com/app\""
    );
    let long = "m".repeat(5000);
    assert_eq!(
        sanitize_event_text(&long, MAX_EVENT_MESSAGE_BYTES),
        format!("{}{TRUNCATION_MARKER}", "m".repeat(MAX_EVENT_MESSAGE_BYTES))
    );
}

// --- events_of (pure) ---------------------------------------------------------

#[test]
fn maps_one_event() {
    let r = reduce(vec![ev(
        "e1",
        json!({
            "type": "Warning",
            "reason": "BackOff",
            "message": "Back-off restarting failed container api in pod checkout-api",
            "count": 12,
            "firstTimestamp": "2026-11-13T11:00:00Z",
            "lastTimestamp": "2026-11-13T11:55:00Z",
            "involvedObject": { "kind": "Pod", "name": POD, "namespace": NS, "fieldPath": "spec.containers{api}" }
        }),
    )]);
    assert!(!r.truncated);
    assert_eq!(r.events.len(), 1);
    let e = &r.events[0];
    assert_eq!(e.type_, KubeEventType::Warning);
    assert_eq!(e.reason.as_deref(), Some("BackOff"));
    assert_eq!(
        e.message.as_deref(),
        Some("Back-off restarting failed container api in pod checkout-api")
    );
    assert_eq!(e.count, 12);
    assert_eq!(e.source.as_deref(), Some("kubelet, worker-2"));
    assert_eq!(e.field_path.as_deref(), Some("spec.containers{api}"));
    assert_eq!(e.first_seen.as_deref(), Some("2026-11-13T11:00:00Z"));
    assert_eq!(e.last_seen.as_deref(), Some("2026-11-13T11:55:00Z"));
    assert_eq!(e.age_secs, Some(300));
    assert_eq!(e.first_age_secs, Some(3600));
}

#[test]
fn event_type_vocabulary() {
    let r = reduce(vec![
        ev(
            "n",
            json!({ "type": "Normal", "lastTimestamp": "2026-11-13T11:59:00Z" }),
        ),
        ev(
            "w",
            json!({ "type": "Warning", "lastTimestamp": "2026-11-13T11:58:00Z" }),
        ),
        ev(
            "o",
            json!({ "type": "Critical<script>", "lastTimestamp": "2026-11-13T11:57:00Z" }),
        ),
        ev(
            "a",
            json!({ "type": null, "lastTimestamp": "2026-11-13T11:56:00Z" }),
        ),
    ]);
    let types: Vec<KubeEventType> = r.events.iter().map(|e| e.type_).collect();
    assert_eq!(
        types,
        vec![
            KubeEventType::Normal,
            KubeEventType::Warning,
            KubeEventType::Other,
            KubeEventType::Other
        ]
    );
}

#[test]
fn newest_first_by_timestamp_not_string() {
    // MicroTime with fractional seconds must compare as a timestamp:
    // "…11:30:00.5Z" > "…11:30:00Z" although "." < "Z" as bytes.
    let r = reduce(vec![
        ev(
            "old",
            json!({ "reason": "Scheduled", "lastTimestamp": "2026-11-13T10:00:00Z" }),
        ),
        ev(
            "micro",
            json!({ "reason": "Micro", "lastTimestamp": null, "firstTimestamp": null,
                    "eventTime": "2026-11-13T11:30:00.500000Z" }),
        ),
        ev(
            "whole",
            json!({ "reason": "Whole", "lastTimestamp": "2026-11-13T11:30:00Z" }),
        ),
        ev(
            "none",
            json!({ "reason": "NoTime", "lastTimestamp": null, "firstTimestamp": null,
                    "metadata": { "name": "none", "namespace": NS } }),
        ),
        ev(
            "new",
            json!({ "reason": "Newest", "lastTimestamp": "2026-11-13T11:59:59Z" }),
        ),
    ]);
    let reasons: Vec<&str> = r.events.iter().filter_map(|e| e.reason.as_deref()).collect();
    assert_eq!(reasons, vec!["Newest", "Micro", "Whole", "Scheduled", "NoTime"]);
    let none = r.events.last().expect("event without time kept, last");
    assert_eq!((none.last_seen.as_deref(), none.age_secs), (None, None));
}

#[test]
fn ties_keep_server_order() {
    let same = json!({ "lastTimestamp": "2026-11-13T11:00:00Z" });
    let mut items = Vec::new();
    for r in ["A", "B", "C"] {
        let mut v = ev(r, same.clone());
        v["reason"] = json!(r);
        items.push(v);
    }
    let reasons: Vec<String> = reduce(items)
        .events
        .into_iter()
        .filter_map(|e| e.reason)
        .collect();
    assert_eq!(reasons, vec!["A", "B", "C"]);
}

#[test]
fn series_count_and_last_seen_win() {
    let r = reduce(vec![ev(
        "s",
        json!({
            "count": 3,
            "lastTimestamp": "2026-11-13T11:00:00Z",
            "series": { "count": 41, "lastObservedTime": "2026-11-13T11:59:00.000000Z" }
        }),
    )]);
    let e = &r.events[0];
    assert_eq!(e.count, 41);
    assert_eq!(e.age_secs, Some(60));
}

#[test]
fn count_defaults_to_one_and_ages_never_negative() {
    let r = reduce(vec![
        ev(
            "c0",
            json!({ "count": 0, "lastTimestamp": "2026-11-13T11:00:00Z" }),
        ),
        ev(
            "cn",
            json!({ "count": -5, "lastTimestamp": "2026-11-13T10:00:00Z" }),
        ),
        ev(
            "cx",
            json!({ "count": null, "lastTimestamp": "2026-11-13T09:00:00Z" }),
        ),
        // clock skew: event "in the future" → age 0, never negative/garbage
        ev(
            "fut",
            json!({ "count": 2, "lastTimestamp": "2026-11-13T13:00:00Z",
                          "firstTimestamp": "2026-11-13T12:30:00Z" }),
        ),
    ]);
    let fut = &r.events[0];
    assert_eq!(
        (fut.count, fut.age_secs, fut.first_age_secs),
        (2, Some(0), Some(0))
    );
    assert!(r.events[1..].iter().all(|e| e.count == 1));
}

#[test]
fn source_falls_back_to_reporting_component() {
    let r = reduce(vec![
        ev(
            "k",
            json!({ "lastTimestamp": "2026-11-13T11:59:00Z",
                        "source": { "component": "kubelet" } }),
        ),
        ev(
            "r",
            json!({ "lastTimestamp": "2026-11-13T11:58:00Z", "source": {},
                        "reportingComponent": "default-scheduler",
                        "reportingInstance": "default-scheduler-kind-control-plane" }),
        ),
        ev(
            "n",
            json!({ "lastTimestamp": "2026-11-13T11:57:00Z", "source": null }),
        ),
    ]);
    let sources: Vec<Option<&str>> = r.events.iter().map(|e| e.source.as_deref()).collect();
    assert_eq!(
        sources,
        vec![
            Some("kubelet"),
            Some("default-scheduler, default-scheduler-kind-control-plane"),
            None
        ]
    );
}

#[test]
fn timestamps_fall_back_in_contract_order() {
    let r = reduce(vec![ev(
        "et",
        json!({ "lastTimestamp": null, "firstTimestamp": null,
                "eventTime": "2026-11-13T11:40:00.000000Z" }),
    )]);
    let e = &r.events[0];
    assert_eq!(e.age_secs, Some(1200));
    assert_eq!(e.first_age_secs, Some(1200));
    assert!(
        e.last_seen
            .as_deref()
            .is_some_and(|s| s.starts_with("2026-11-13T11:40:00"))
    );
    let r = reduce(vec![ev(
        "ct",
        json!({ "lastTimestamp": null, "firstTimestamp": null,
                "metadata": { "name": "ct", "namespace": NS, "creationTimestamp": "2026-11-13T11:50:00Z" } }),
    )]);
    assert_eq!(r.events[0].last_seen.as_deref(), Some("2026-11-13T11:50:00Z"));
    assert_eq!(r.events[0].first_seen.as_deref(), Some("2026-11-13T11:50:00Z"));
}

#[test]
fn foreign_involved_objects_are_dropped() {
    let r = reduce(vec![
        ev("mine", json!({ "reason": "Mine" })),
        ev(
            "other-pod",
            json!({ "reason": "OtherPod",
            "involvedObject": { "kind": "Pod", "name": "someone-else", "namespace": NS } }),
        ),
        ev(
            "other-kind",
            json!({ "reason": "OtherKind",
            "involvedObject": { "kind": "ReplicaSet", "name": POD, "namespace": NS } }),
        ),
        ev(
            "other-ns",
            json!({ "reason": "OtherNs",
            "involvedObject": { "kind": "Pod", "name": POD, "namespace": "kube-system" } }),
        ),
        ev(
            "no-ns",
            json!({ "reason": "NoNs",
            "involvedObject": { "kind": "Pod", "name": POD } }),
        ),
    ]);
    let reasons: Vec<&str> = r.events.iter().filter_map(|e| e.reason.as_deref()).collect();
    assert_eq!(reasons, vec!["Mine", "NoNs"]);
}

#[test]
fn untrusted_strings_are_sanitized_and_capped() {
    let r = reduce(vec![ev(
        "evil",
        json!({
            "reason": format!("Bad\u{1b}[2J{}", "r".repeat(400)),
            "message": format!("pull \u{202E}gnp.exe\u{200B} from https://u:{MARKER}@reg.example/x {}", "m".repeat(3000)),
            "source": { "component": format!("comp\u{0007}{}", "c".repeat(600)), "host": "h" },
            "involvedObject": { "kind": "Pod", "name": POD, "namespace": NS,
                                "fieldPath": format!("spec.containers{{a\u{FEFF}}}{}", "f".repeat(400)) }
        }),
    )]);
    let e = &r.events[0];
    let reason = e.reason.as_deref().unwrap_or_default();
    let message = e.message.as_deref().unwrap_or_default();
    let source = e.source.as_deref().unwrap_or_default();
    let field = e.field_path.as_deref().unwrap_or_default();
    for (s, cap) in [
        (reason, MAX_EVENT_REASON_BYTES),
        (message, MAX_EVENT_MESSAGE_BYTES),
        (source, MAX_EVENT_SOURCE_BYTES),
        (field, MAX_FIELD_PATH_BYTES),
    ] {
        assert!(s.ends_with(TRUNCATION_MARKER), "capped with marker: {s:.40}");
        assert!(
            s.len() <= cap + TRUNCATION_MARKER.len(),
            "over cap {cap}: {}",
            s.len()
        );
        assert!(
            !s.chars()
                .any(|c| c.is_control() || matches!(c, '\u{202E}' | '\u{200B}' | '\u{FEFF}')),
            "control/bidi/zero-width left in {s:.40}"
        );
    }
    assert!(!message.contains(MARKER), "URL userinfo must be masked");
    assert!(message.contains("https://***@reg.example/x"), "{message:.120}");
}

#[test]
fn empty_strings_become_none() {
    let r = reduce(vec![ev(
        "e",
        json!({ "reason": "", "message": "", "source": { "component": "" } }),
    )]);
    let e = &r.events[0];
    assert_eq!(
        (e.reason.as_deref(), e.message.as_deref(), e.source.as_deref()),
        (None, None, None)
    );
}

#[test]
fn cap_keeps_the_newest_and_sets_truncated() {
    let base: Timestamp = "2026-11-13T00:00:00Z".parse().expect("ts");
    let items: Vec<Value> = (0..(MAX_EVENTS + 20))
        .map(|i| {
            let ts = base
                .checked_add(k8s_openapi::jiff::SignedDuration::from_secs(i as i64 * 60))
                .expect("ts add");
            ev(
                &format!("e{i}"),
                json!({ "reason": format!("R{i}"), "lastTimestamp": ts.to_string() }),
            )
        })
        .collect();
    let r = reduce(items);
    assert!(r.truncated);
    assert_eq!(r.events.len(), MAX_EVENTS);
    assert_eq!(
        r.events[0].reason.as_deref(),
        Some(format!("R{}", MAX_EVENTS + 19).as_str())
    );
    assert_eq!(r.events[MAX_EVENTS - 1].reason.as_deref(), Some("R20"));
}

#[test]
fn server_pagination_sets_truncated() {
    for meta in [json!({ "continue": "abc" }), json!({ "remainingItemCount": 7 })] {
        let list: List<Event> =
            serde_json::from_value(list_json(vec![ev("e", json!({}))], meta.clone())).expect("list");
        assert!(events_of(&list, NS, POD, now()).truncated, "{meta}");
    }
    let list: List<Event> =
        serde_json::from_value(list_json(vec![ev("e", json!({}))], json!({ "continue": "" }))).expect("list");
    assert!(!events_of(&list, NS, POD, now()).truncated);
}

#[test]
fn empty_list_is_empty_not_truncated() {
    assert_eq!(
        reduce(vec![]),
        ResourceEvents {
            events: vec![],
            truncated: false
        }
    );
}

// --- pod_events: fake API server ------------------------------------------------

struct Fake {
    port: u16,
    requests: Arc<Mutex<Vec<String>>>,
}

fn fake_server(status_line: &'static str, body: Vec<u8>) -> Fake {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let seen = Arc::clone(&requests);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 8192];
            let n = stream.read(&mut buf).unwrap_or(0);
            let head = String::from_utf8_lossy(&buf[..n]);
            if let Some(first) = head.lines().next()
                && let Ok(mut v) = seen.lock()
            {
                v.push(first.to_owned());
            }
            let mut response = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            )
            .into_bytes();
            response.extend_from_slice(&body);
            let _ = stream.write_all(&response);
            let _ = stream.flush();
        }
    });
    Fake { port, requests }
}

/// Accepts, never answers (send/headers stall).
fn hung_server() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming().flatten() {
            held.push(stream);
        }
    });
    port
}

/// Sends 200 headers + a partial body, then stalls (body read must be bounded).
fn stalled_body_server() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 8192];
            let _ = stream.read(&mut buf);
            let _ = stream.write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: 100000\r\n\r\n{\"kind\":\"EventList\",\"items\":[",
            );
            let _ = stream.flush();
            held.push(stream);
        }
    });
    port
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let client = kube::Client::try_from(kube::Config::new(uri)).expect("client");
    ClusterConnection::from_client(client, "events-test")
}

async fn run(
    conn: &ClusterConnection,
    ns: &str,
    pod: &str,
    timeout: Duration,
) -> Result<ResourceEvents, K8xError> {
    tokio::time::timeout(BOUND, pod_events(conn, ns, pod, timeout))
        .await
        .unwrap_or_else(|_| Err(K8xError::IpcValidation("test bound elapsed".to_owned())))
}

fn status_body(code: u16, reason: &str) -> Vec<u8> {
    serde_json::to_vec(&json!({
        "kind": "Status", "apiVersion": "v1", "status": "Failure",
        "message": format!("events is forbidden: {MARKER}"),
        "reason": reason, "code": code
    }))
    .expect("json")
}

/// Minimal `application/x-www-form-urlencoded` decoder (test-only).
fn form_decode(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => out.push(b' '),
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).unwrap_or("");
                out.push(u8::from_str_radix(hex, 16).unwrap_or(b'?'));
                i += 2;
            }
            b => out.push(b),
        }
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `GET <path>?<query> HTTP/1.1` → (path, decoded query pairs).
fn parse_request_line(line: &str) -> (String, Vec<(String, String)>) {
    let target = line.split(' ').nth(1).unwrap_or("");
    let (path, query) = target.split_once('?').unwrap_or((target, ""));
    let pairs = query
        .split('&')
        .filter(|p| !p.is_empty())
        .map(|p| {
            let (k, v) = p.split_once('=').unwrap_or((p, ""));
            (form_decode(k), form_decode(v))
        })
        .collect();
    (path.to_owned(), pairs)
}

#[tokio::test]
async fn invalid_names_make_zero_requests() {
    let fake = fake_server("200 OK", b"{}".to_vec());
    let conn = conn_for(fake.port);
    for (ns, pod, field) in [
        ("default/secrets?", "p", "namespace"),
        ("*", "p", "namespace"),
        ("", "p", "namespace"),
        ("Default", "p", "namespace"),
        ("default", "../secrets", "pod"),
        ("default", "", "pod"),
        ("default", "p,involvedObject.kind=Secret", "pod"),
        ("default", "p=x", "pod"),
        ("default", &"a".repeat(254), "pod"),
    ] {
        match run(&conn, ns, pod, EVENTS_TIMEOUT).await {
            Err(K8xError::IpcValidation(msg)) => {
                assert!(msg.starts_with(field), "message must start with `{field}`: {msg}");
            }
            other => panic!("({ns:?}, {pod:?}) expected IpcValidation, got {other:?}"),
        }
    }
    assert!(
        fake.requests.lock().expect("lock").is_empty(),
        "no request may be sent"
    );
}

#[tokio::test]
async fn lists_events_with_field_selector_and_limit() {
    let body = serde_json::to_vec(&list_json(
        vec![
            ev(
                "e1",
                json!({ "reason": "Older", "lastTimestamp": "2026-11-13T10:00:00Z" }),
            ),
            ev(
                "e2",
                json!({ "reason": "Newer", "type": "Warning", "lastTimestamp": "2026-11-13T11:00:00Z" }),
            ),
        ],
        json!({ "resourceVersion": "42" }),
    ))
    .expect("json");
    let fake = fake_server("200 OK", body);
    let conn = conn_for(fake.port);
    let r = run(&conn, NS, POD, EVENTS_TIMEOUT).await.expect("events ok");
    let reasons: Vec<&str> = r.events.iter().filter_map(|e| e.reason.as_deref()).collect();
    assert_eq!(reasons, vec!["Newer", "Older"]);
    assert!(!r.truncated);

    let reqs = fake.requests.lock().expect("lock").clone();
    assert_eq!(reqs.len(), 1, "exactly one request: {reqs:?}");
    assert!(reqs[0].starts_with("GET "), "read-only GET: {}", reqs[0]);
    let (path, pairs) = parse_request_line(&reqs[0]);
    assert_eq!(path, format!("/api/v1/namespaces/{NS}/events"));
    let get = |k: &str| pairs.iter().find(|(pk, _)| pk == k).map(|(_, v)| v.clone());
    let mut selector: Vec<String> = get("fieldSelector")
        .unwrap_or_default()
        .split(',')
        .map(str::to_owned)
        .collect();
    selector.sort();
    assert_eq!(
        selector,
        vec![
            "involvedObject.kind=Pod".to_owned(),
            format!("involvedObject.name={POD}")
        ]
    );
    assert_eq!(get("limit"), Some(MAX_EVENTS_FETCH.to_string()));
    assert!(get("watch").is_none(), "list, not watch");
}

#[tokio::test]
async fn forbidden_maps_to_rbac_hint_without_body() {
    let fake = fake_server("403 Forbidden", status_body(403, "Forbidden"));
    let conn = conn_for(fake.port);
    match run(&conn, NS, POD, EVENTS_TIMEOUT).await {
        Err(e @ K8xError::K8s { .. }) => {
            let msg = e.to_string();
            assert!(!msg.contains(MARKER), "body leaked: {msg}");
            assert!(
                msg.contains("list") && msg.contains("events") && msg.contains(NS),
                "{msg}"
            );
            match e {
                K8xError::K8s { code, .. } => assert_eq!(code, K8sErrorCode::Forbidden),
                _ => unreachable!(),
            }
        }
        other => panic!("expected K8s 403, got {other:?}"),
    }
}

#[tokio::test]
async fn not_found_maps_without_body() {
    let fake = fake_server("404 Not Found", status_body(404, "NotFound"));
    let conn = conn_for(fake.port);
    match run(&conn, NS, POD, EVENTS_TIMEOUT).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::NotFound);
            assert!(!reason.contains(MARKER) && !hint.contains(MARKER));
        }
        other => panic!("expected K8s 404, got {other:?}"),
    }
}

#[tokio::test]
async fn undecodable_body_is_a_static_error() {
    for body in [
        format!("{{\"kind\":\"EventList\",\"items\":\"{MARKER}\"}}").into_bytes(),
        format!("{{\"kind\":\"PodList\",\"apiVersion\":\"v1\",\"items\":[],\"x\":\"{MARKER}\"}}")
            .into_bytes(),
        format!("not json {MARKER}").into_bytes(),
    ] {
        let fake = fake_server("200 OK", body);
        let conn = conn_for(fake.port);
        match run(&conn, NS, POD, EVENTS_TIMEOUT).await {
            Err(K8xError::K8s { code, reason, hint }) => {
                assert_eq!(code, K8sErrorCode::Unknown);
                assert_eq!(reason, "invalid events response");
                assert!(
                    !hint.is_empty() && !hint.contains(MARKER),
                    "server bytes leaked: {hint}"
                );
            }
            other => panic!("expected static decode error, got {other:?}"),
        }
    }
}

#[tokio::test]
async fn oversized_body_is_rejected_without_echo() {
    let mut body = format!(
        "{{\"kind\":\"EventList\",\"apiVersion\":\"v1\",\"metadata\":{{}},\"items\":[],\"pad\":\"{MARKER}"
    )
    .into_bytes();
    body.resize(MAX_EVENTS_LIST_BYTES + 16, b'x');
    body.extend_from_slice(b"\"}");
    let fake = fake_server("200 OK", body);
    let conn = conn_for(fake.port);
    match run(&conn, NS, POD, EVENTS_TIMEOUT).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "response too large");
            assert!(!hint.is_empty() && !hint.contains(MARKER), "{hint}");
        }
        other => panic!("expected size error, got {other:?}"),
    }
}

#[tokio::test]
async fn body_exactly_at_cap_is_accepted() {
    let mut body = serde_json::to_vec(&list_json(vec![ev("e1", json!({}))], json!({}))).expect("json");
    // pad with JSON whitespace up to exactly the cap (still valid JSON)
    body.resize(MAX_EVENTS_LIST_BYTES, b' ');
    let fake = fake_server("200 OK", body);
    let conn = conn_for(fake.port);
    let r = run(&conn, NS, POD, EVENTS_TIMEOUT)
        .await
        .expect("at-cap body is fine");
    assert_eq!(r.events.len(), 1);
}

#[tokio::test]
async fn hung_server_times_out() {
    let conn = conn_for(hung_server());
    let started = Instant::now();
    match run(&conn, NS, POD, Duration::from_millis(300)).await {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout");
            assert!(!hint.is_empty());
        }
        other => panic!("expected timeout, got {other:?}"),
    }
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "timeout must bound the call"
    );
}

#[tokio::test]
async fn stalled_body_times_out() {
    let conn = conn_for(stalled_body_server());
    let started = Instant::now();
    match run(&conn, NS, POD, Duration::from_millis(300)).await {
        Err(K8xError::K8s { code, reason, .. }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout", "the body read must be inside the timeout");
        }
        other => panic!("expected timeout, got {other:?}"),
    }
    assert!(
        started.elapsed() < Duration::from_secs(5),
        "timeout must bound the body read"
    );
}

#[test]
fn frozen_constants() {
    assert_eq!(EVENTS_TIMEOUT, Duration::from_secs(10));
    assert_eq!(MAX_EVENTS_FETCH, 500);
    assert_eq!(MAX_EVENTS_LIST_BYTES, 2 * 1024 * 1024);
    assert_eq!(MAX_EVENTS, 100);
    assert_eq!(
        (
            MAX_EVENT_REASON_BYTES,
            MAX_EVENT_MESSAGE_BYTES,
            MAX_EVENT_SOURCE_BYTES,
            MAX_FIELD_PATH_BYTES
        ),
        (128, 1024, 512, 253)
    );
}

/// Real apiserver (kind): events of a `kube-system` pod. `just it "-E 'binary(pod_events)'"`.
#[tokio::test]
async fn e2e_events_of_kube_system_pod() {
    if std::env::var("K8X_E2E").as_deref() != Ok("1") {
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("connect to kind");
    let pods: kube::Api<k8s_openapi::api::core::v1::Pod> =
        kube::Api::namespaced(conn.client().clone(), "kube-system");
    let list = pods
        .list(&kube::api::ListParams::default().limit(1))
        .await
        .expect("list");
    let name = list.items[0].metadata.name.clone().expect("name");
    let r = pod_events(&conn, "kube-system", &name, EVENTS_TIMEOUT)
        .await
        .expect("events");
    assert!(r.events.len() <= MAX_EVENTS);
    assert!(
        r.events
            .windows(2)
            .all(|w| w[0].age_secs.unwrap_or(u32::MAX) <= w[1].age_secs.unwrap_or(u32::MAX))
    );
}
