//! CS-H1c acceptance tests — CS-H1 security-review follow-ups
//! (openspec/changes/cs-h1c-error-body-cap/design.md §4–§7):
//! L1 `map_kube_error` transport branch, L2 log-request echo, L5 capped
//! sanitizer contracts (functional side; allocation side lives in
//! `alloc_amplification.rs`), L6 shared metrics container budget, L8
//! `PodRow` text through the shared sanitizer.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::process::{ExitStatus, Output};
use std::sync::Arc;
use std::time::Duration;

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use k8x_core::echo::MAX_ECHO_CHARS;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::error::map_kube_error;
use k8x_kube::events::{MAX_EVENT_MESSAGE_BYTES, sanitize_event_text};
use k8x_kube::log_stream::check_log_request;
use k8x_kube::logs::LogRequest;
use k8x_kube::metrics::{
    MAX_LIST_SAMPLE_CONTAINERS, MAX_SAMPLE_CONTAINERS, MetricsListState, PodMetricsList, USAGE_TIMEOUT,
    pod_usage_list,
};
use k8x_kube::resources::{MAX_POD_STATUS_CHARS, MAX_POD_TEXT_CHARS, pod_row};
use k8x_kube::sanitize::{CAP_MARKER, neutralize_char, sanitize_capped, sanitize_display};
use serde_json::json;

const MARKER: &str = "H1C-FOLLOWUP-SECRET-MARKER";

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8s error, got {other:?}"),
    }
}

/// True when every char of `s` is left unchanged by the shared policy.
fn is_clean(s: &str) -> bool {
    s.chars().all(|c| neutralize_char(c) == c)
}

// ===========================================================================
// L1 — transport branch of `map_kube_error`: static reasons, sanitized summary
// ===========================================================================

#[test]
fn service_and_auth_errors_get_a_static_reason() {
    let cases = [
        (
            kube::Error::Service(Box::new(std::io::Error::other(format!(
                "{MARKER} exec stdout TOKEN=abc\u{1b}[31m"
            )))),
            "request failed",
        ),
        (
            kube::Error::Auth(kube::client::AuthError::AuthExec(format!("{MARKER} token=abc"))),
            "authentication failed",
        ),
        (
            kube::Error::Auth(kube::client::AuthError::AuthExecRun {
                cmd: format!("{MARKER}-plugin"),
                out: Box::new(Output {
                    status: ExitStatus::default(),
                    stdout: format!("{{\"token\":\"{MARKER}\"}}").into_bytes(),
                    stderr: format!("{MARKER}\u{1b}]52;c;ZXZpbA==\u{7}").into_bytes(),
                }),
            }),
            "authentication failed",
        ),
    ];
    for (err, want) in cases {
        let mapped = map_kube_error(&err, "list", "pods", Some("shop"));
        let (code, reason, hint) = k8s_parts(&mapped);
        assert_eq!(code, K8sErrorCode::Unknown, "{mapped:?}");
        assert_eq!(reason, want, "{mapped:?}");
        assert!(!hint.is_empty(), "hint must never be empty (D7)");
        assert!(
            !format!("{mapped:?}").contains(MARKER),
            "exec/service text leaked: {mapped:?}"
        );
    }
}

#[test]
fn other_transport_summaries_are_sanitized_and_capped() {
    let err = kube::Error::ReadEvents(std::io::Error::other(format!(
        "boom\u{1b}[2J\u{202E}\u{200B}{}",
        "y".repeat(1000)
    )));
    let (code, reason, hint) = k8s_parts(&map_kube_error(&err, "watch", "pods", None));
    assert_eq!(code, K8sErrorCode::Unknown);
    assert!(
        reason.contains("boom"),
        "summary keeps the transport text: {reason:?}"
    );
    assert!(
        is_clean(&reason),
        "summary must pass the shared sanitizer: {reason:?}"
    );
    assert!(reason.chars().count() <= 160, "{}", reason.chars().count());
    assert!(!hint.is_empty());
}

// ===========================================================================
// L2 — log-request validation echoes caller names escaped + capped
// ===========================================================================

fn log_err(req: &LogRequest) -> String {
    check_log_request(req).expect_err("invalid").to_string()
}

#[test]
fn log_request_validation_echoes_names_escaped_and_capped() {
    // Bad pod (ANSI + 1000 chars) with a bidi namespace (echoed in the hint).
    let msg = log_err(&LogRequest {
        namespace: "ns\u{202E}x".into(),
        pod: format!("\u{1b}[31m{}", "a".repeat(1000)),
        ..Default::default()
    });
    assert!(!msg.contains('\u{1b}') && !msg.contains('\u{202E}'), "{msg:?}");
    assert!(
        !msg.contains(&"a".repeat(MAX_ECHO_CHARS + 1)),
        "pod echo is capped: {msg}"
    );
    assert!(msg.contains("DNS-1123"), "{msg}");

    // Bad namespace.
    let msg = log_err(&LogRequest {
        namespace: format!("\u{202E}{}", "n".repeat(1000)),
        pod: "web-1".into(),
        ..Default::default()
    });
    assert!(!msg.contains('\u{202E}'), "{msg:?}");
    assert!(!msg.contains(&"n".repeat(MAX_ECHO_CHARS + 1)), "{msg}");

    // Bad container.
    let msg = log_err(&LogRequest {
        namespace: "shop".into(),
        pod: "web-1".into(),
        container: Some(format!("\u{2066}{}", "c".repeat(1000))),
        ..Default::default()
    });
    assert!(!msg.contains('\u{2066}'), "{msg:?}");
    assert!(!msg.contains(&"c".repeat(MAX_ECHO_CHARS + 1)), "{msg}");
}

#[test]
fn regression_plain_invalid_log_names_are_still_shown() {
    let msg = log_err(&LogRequest {
        namespace: "shop".into(),
        pod: "Bad_Pod".into(),
        ..Default::default()
    });
    assert!(msg.contains("Bad_Pod") && msg.contains("pod"), "{msg}");
}

// ===========================================================================
// L5 — capped sanitizer contracts (functional)
// ===========================================================================

/// The frozen reference: sanitize everything, then cap by chars.
fn reference(s: &str, max: usize) -> String {
    if max == 0 {
        return String::new();
    }
    let full = sanitize_display(s);
    if full.chars().count() <= max {
        return full;
    }
    let mut out: String = full.chars().take(max - 1).collect();
    out.push(CAP_MARKER);
    out
}

#[test]
fn regression_sanitize_capped_equals_sanitize_then_cap() {
    let long_c1: String = std::iter::repeat_n('\u{85}', 1000).collect();
    let corpus = [
        String::new(),
        "a".into(),
        "ab".into(),
        "abc".into(),
        "héllo wörld 日本 🚀".into(),
        "x\u{1b}[31my\u{202E}z\u{200B}\u{E0041}\u{FE0F}".into(),
        "line\nbreak\ttab\r\u{2028}\u{2029}".into(),
        long_c1,
        "a".repeat(256),
        "a".repeat(257),
        "🚀".repeat(300),
    ];
    for s in &corpus {
        for max in [0, 1, 2, 3, 5, 64, 255, 256, 257, 1000] {
            assert_eq!(sanitize_capped(s, max), reference(s, max), "max {max} for {s:?}");
        }
    }
}

#[test]
fn regression_event_text_never_leaks_userinfo_cut_by_a_scan_window() {
    // A credential longer than any bounded scan window: whatever the window,
    // an authority still open at its end must be masked (design.md §4).
    let password = "p".repeat(100_000);
    for prefix in [String::new(), "x".repeat(900), "y ".repeat(2000)] {
        let s = format!("{prefix} postgres://user:{password}@db:5432/app tail");
        let out = sanitize_event_text(&s, MAX_EVENT_MESSAGE_BYTES);
        assert!(
            !out.contains("user"),
            "userinfo leaked (prefix {}): {out}",
            prefix.len()
        );
        assert!(
            !out.contains("pppppppp"),
            "password leaked (prefix {})",
            prefix.len()
        );
    }
}

#[test]
fn regression_event_text_of_a_huge_input_equals_that_of_a_prefix() {
    let short = sanitize_event_text(&"a".repeat(1100), MAX_EVENT_MESSAGE_BYTES);
    assert_eq!(
        sanitize_event_text(&"a".repeat(1_000_000), MAX_EVENT_MESSAGE_BYTES),
        short
    );
    let c1 = |n: usize| -> String { std::iter::repeat_n('\u{85}', n).collect() };
    assert_eq!(
        sanitize_event_text(&c1(1_000_000), MAX_EVENT_MESSAGE_BYTES),
        sanitize_event_text(&c1(1100), MAX_EVENT_MESSAGE_BYTES)
    );
}

// ===========================================================================
// L6 — one container budget per metrics list
// ===========================================================================

fn list_body(containers_per_item: &[usize]) -> Vec<u8> {
    let ts = Timestamp::now().to_string();
    let items: Vec<String> = containers_per_item
        .iter()
        .enumerate()
        .map(|(i, n)| {
            let containers = vec!["{\"name\":\"c\"}"; *n].join(",");
            format!(
                "{{\"metadata\":{{\"name\":\"p{i}\",\"namespace\":\"shop\"}},\"timestamp\":\"{ts}\",\
                 \"window\":\"15s\",\"containers\":[{containers}]}}"
            )
        })
        .collect();
    format!("{{\"kind\":\"PodMetricsList\",\"items\":[{}]}}", items.join(",")).into_bytes()
}

fn decode(body: &[u8]) -> PodMetricsList {
    serde_json::from_slice(body).expect("decodes")
}

#[test]
fn metrics_list_container_budget_is_shared_across_items() {
    assert_eq!(MAX_LIST_SAMPLE_CONTAINERS, 16 * 1024);
    let full = MAX_LIST_SAMPLE_CONTAINERS / MAX_SAMPLE_CONTAINERS;

    // Exactly the budget, then an item without containers: all kept.
    let mut sizes = vec![MAX_SAMPLE_CONTAINERS; full];
    sizes.push(0);
    let list = decode(&list_body(&sizes));
    assert_eq!(list.items.len(), full + 1);
    assert!(!list.items_truncated);

    // One container over the budget: that item is discarded and every later
    // item is drained; the list is truncated, kept items are complete.
    let mut sizes = vec![MAX_SAMPLE_CONTAINERS; full];
    sizes.extend([1, 0, 3]);
    let list = decode(&list_body(&sizes));
    assert_eq!(list.items.len(), full);
    assert!(list.items_truncated);
    assert!(list.items.iter().all(|i| !i.containers_truncated));
    let total: usize = list.items.iter().map(|i| i.containers.len()).sum();
    assert!(total <= MAX_LIST_SAMPLE_CONTAINERS, "{total}");

    // The hostile shape: 2000 × 256 containers.
    let list = decode(&list_body(&vec![MAX_SAMPLE_CONTAINERS; 2000]));
    assert!(list.items_truncated);
    assert_eq!(list.items.len(), full);
}

#[test]
fn regression_per_item_container_cap_keeps_its_semantics_under_the_budget() {
    // Budget left: an item over MAX_SAMPLE_CONTAINERS is kept as
    // `containers_truncated` (→ InvalidResponse), the list is not truncated.
    let list = decode(&list_body(&[MAX_SAMPLE_CONTAINERS + 1, 2]));
    assert_eq!(list.items.len(), 2);
    assert!(list.items[0].containers_truncated);
    assert!(!list.items[1].containers_truncated);
    assert!(!list.items_truncated);

    // A realistic large list (2000 pods × 8 containers = 16 000) fits.
    let list = decode(&list_body(&vec![8; 2000]));
    assert_eq!(list.items.len(), 2000);
    assert!(!list.items_truncated);
}

fn reply_server(body: Vec<u8>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let body = Arc::new(body);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let body = Arc::clone(&body);
            std::thread::spawn(move || {
                let mut head = Vec::new();
                let mut buf = [0u8; 1024];
                while !head.windows(4).any(|w| w == b"\r\n\r\n") {
                    match stream.read(&mut buf) {
                        Ok(0) | Err(_) => return,
                        Ok(n) => head.extend_from_slice(&buf[..n]),
                    }
                }
                let head = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    body.len()
                );
                let _ = stream.write_all(head.as_bytes());
                let _ = stream.write_all(&body);
                let _ = stream.flush();
            });
        }
    });
    port
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_namespace = "shop".to_owned();
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "h1c-followups")
}

#[tokio::test]
async fn metrics_usage_list_over_the_container_budget_is_truncated() {
    let port = reply_server(list_body(&vec![MAX_SAMPLE_CONTAINERS; 2000]));
    let list = tokio::time::timeout(
        Duration::from_secs(15),
        pod_usage_list(&conn_for(port), Some("shop"), None, USAGE_TIMEOUT),
    )
    .await
    .expect("bounded")
    .expect("a list never fails after validation");
    assert_eq!(list.state, MetricsListState::Available, "{:?}", list.state);
    assert!(list.truncated);
    assert!(list.items.len() <= MAX_LIST_SAMPLE_CONTAINERS / MAX_SAMPLE_CONTAINERS);
}

// ===========================================================================
// L8 — PodRow free text through the shared sanitizer (CLI terminal escapes)
// ===========================================================================

fn now() -> Timestamp {
    "2026-11-13T12:00:00Z".parse().expect("valid ts")
}

fn pod_with(name: &str, ns: &str, node: &str, ip: &str, waiting: &str) -> Pod {
    serde_json::from_value(json!({
        "metadata": { "name": name, "namespace": ns, "creationTimestamp": "2026-11-13T11:00:00Z" },
        "spec": { "nodeName": node, "containers": [{ "name": "app" }] },
        "status": {
            "phase": "Pending", "podIP": ip,
            "containerStatuses": [{
                "name": "app", "ready": false, "restartCount": 0, "image": "x", "imageID": "",
                "state": { "waiting": { "reason": waiting } }
            }]
        }
    }))
    .expect("pod")
}

#[test]
fn pod_row_text_fields_go_through_the_shared_sanitizer() {
    let osc52 = "\u{1b}]52;c;ZXZpbA==\u{7}Evil";
    let row = pod_row(
        &pod_with(
            "web\u{1b}[2J-1",
            "shop\u{202E}",
            "node\u{7}\u{200B}",
            "10.0.0.1\u{1b}[0m",
            osc52,
        ),
        now(),
    );
    for (field, value) in [
        ("name", row.name.as_str()),
        ("namespace", row.namespace.as_str()),
        ("status", row.status.as_str()),
        ("ip", row.ip.as_deref().unwrap_or_default()),
        ("node", row.node.as_deref().unwrap_or_default()),
    ] {
        assert!(
            is_clean(value),
            "{field} must pass the shared sanitizer: {value:?}"
        );
    }
    assert_eq!(row.status, sanitize_capped(osc52, MAX_POD_STATUS_CHARS));
    assert!(row.status.contains("Evil"));

    // Over-long values are capped.
    let long = "A".repeat(1000);
    let row = pod_row(&pod_with(&long, &long, &long, &long, &long), now());
    assert_eq!(row.status, sanitize_capped(&long, MAX_POD_STATUS_CHARS));
    assert_eq!(row.name, sanitize_capped(&long, MAX_POD_TEXT_CHARS));
    assert_eq!(row.namespace, sanitize_capped(&long, MAX_POD_TEXT_CHARS));
    assert_eq!(
        row.ip.as_deref(),
        Some(sanitize_capped(&long, MAX_POD_TEXT_CHARS).as_str())
    );
    assert_eq!(
        row.node.as_deref(),
        Some(sanitize_capped(&long, MAX_POD_TEXT_CHARS).as_str())
    );
}

#[test]
fn regression_plain_pod_row_values_are_unchanged() {
    let row = pod_with("web-1", "shop", "worker-2", "10.0.0.7", "CrashLoopBackOff");
    let row = pod_row(&row, now());
    assert_eq!(row.name, "web-1");
    assert_eq!(row.namespace, "shop");
    assert_eq!(row.status, "CrashLoopBackOff");
    assert_eq!(row.ip.as_deref(), Some("10.0.0.7"));
    assert_eq!(row.node.as_deref(), Some("worker-2"));
}
