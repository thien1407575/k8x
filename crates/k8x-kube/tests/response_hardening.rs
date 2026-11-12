//! CS-H1 acceptance tests — response hardening follow-ups of the CS-08a,
//! CS-15, CS-17 Step A, CS-13a-1 and CS-08b-1 security reviews
//! (openspec/changes/cs-h1-response-hardening/design.md — frozen).
//!
//! Sections: §1 `Status.reason` tokens · §2 decode amplification (metrics,
//! table, discovery, events) · §3 shared display sanitizer · §5 small LOWs
//! (metrics L1–L3, discovery throttle, body-phase slow-loris).
//!
//! RED vs REGRESSION: memory amplification is not observable from safe test
//! code (a counting allocator would need an unapproved exception), so only tests with a
//! functional discriminator are red at planning time. Tests named
//! `regression_*` pass on the planning commit by design and guard the
//! behaviour the implementer must keep (design.md §Test map).
//!
//! No cluster needed: pure functions + a loopback fake API server on
//! `std::net` (self-contained — no new deps).

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::Arc;
use std::time::{Duration, Instant};

use k8s_openapi::api::core::v1::Pod;
use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{
    ApiResourceInfo, ClusterDiscovery, DISCOVERY_MIN_FORCED_REFRESH, DISCOVERY_TTL, DiscoveryCache, discover,
    parse_aggregated,
};
use k8x_kube::error::{MAX_STATUS_REASON_LEN, map_kube_error, status_reason_token};
use k8x_kube::events::{MAX_EVENTS, MAX_EVENTS_FETCH, pod_events, sanitize_event_text};
use k8x_kube::metrics::{
    MAX_POD_METRICS_ITEMS, MAX_SAMPLE_CONTAINERS, MetricsListState, MetricsSample, PodMetrics,
    ResourceAmounts, USAGE_TIMEOUT, UnavailableReason, fetch_pod_metrics, pod_usage_list, pod_usage_of,
    usage_summary_of,
};
use k8x_kube::sanitize::{REPLACEMENT_CHAR, neutralize_char, sanitize_display};
use k8x_kube::table::{
    MAX_CELL_CHARS, TableCell, TableListRequest, TablePlan, cell_text, list_table, parse_table,
};
use serde_json::{Value, json};

const MARKER: &str = "SECRET-BODY-MARKER-CSH1";
const BOUND: Duration = Duration::from_secs(10);
const MI: u64 = 1024 * 1024;
const NS: &str = "shop";
const POD: &str = "web-1";
const EVENTS_PATH: &str = "/api/v1/namespaces/shop/events";
const METRICS_LIST_PATH: &str = "/apis/metrics.k8s.io/v1beta1/namespaces/shop/pods";
const METRICS_POD_PATH: &str = "/apis/metrics.k8s.io/v1beta1/namespaces/shop/pods/web-1";
const CERTS_PATH: &str = "/apis/cert-manager.io/v1/namespaces/shop/certificates";

fn now() -> Timestamp {
    "2026-11-12T10:00:00Z".parse().expect("valid ts")
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String, String) {
    match err {
        K8xError::K8s { code, reason, hint } => (*code, reason.clone(), hint.clone()),
        other => panic!("expected K8s error, got {other:?}"),
    }
}

// ===========================================================================
// Loopback fake API server (exact path routing; query ignored)
// ===========================================================================

#[derive(Clone)]
enum Body {
    Full(Vec<u8>),
    /// `Content-Length: declared`; `prefix` is written at once, then one byte
    /// every 100 ms (body-phase slow-loris / stalled error body).
    Trickle {
        declared: usize,
        prefix: Vec<u8>,
    },
}

#[derive(Clone)]
struct Route {
    path: &'static str,
    status: &'static str,
    body: Body,
}

fn route(path: &'static str, status: &'static str, body: &Value) -> Route {
    Route {
        path,
        status,
        body: Body::Full(body.to_string().into_bytes()),
    }
}

fn raw_route(path: &'static str, status: &'static str, body: Vec<u8>) -> Route {
    Route {
        path,
        status,
        body: Body::Full(body),
    }
}

fn trickle_route(path: &'static str, status: &'static str, prefix: &[u8]) -> Route {
    Route {
        path,
        status,
        body: Body::Trickle {
            declared: 1024 * 1024,
            prefix: prefix.to_vec(),
        },
    }
}

/// A Kubernetes `Status` error body: `message` carries [`MARKER`].
fn status_body(code: u16, reason: &str) -> Value {
    json!({
        "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "message": format!("{MARKER} server-side message must never be echoed"),
        "reason": reason, "code": code
    })
}

fn serve(routes: Vec<Route>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let routes = Arc::new(routes);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let routes = Arc::clone(&routes);
            std::thread::spawn(move || handle(stream, &routes));
        }
    });
    port
}

fn handle(mut stream: TcpStream, routes: &[Route]) {
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => head.extend_from_slice(&buf[..n]),
        }
        if head.len() > 64 * 1024 {
            return;
        }
    }
    let text = String::from_utf8_lossy(&head);
    let target = text.split_whitespace().nth(1).unwrap_or_default().to_owned();
    let path = target.split('?').next().unwrap_or_default();
    let Some(route) = routes.iter().find(|r| r.path == path) else {
        let _ = stream.write_all(
            b"HTTP/1.1 404 Not Found\r\nContent-Type: text/plain\r\nContent-Length: 9\r\nConnection: close\r\n\r\nnot found",
        );
        return;
    };
    match &route.body {
        Body::Full(body) => {
            let head = format!(
                "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                route.status,
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(body);
            let _ = stream.flush();
        }
        Body::Trickle { declared, prefix } => {
            let head = format!(
                "HTTP/1.1 {}\r\nContent-Type: application/json\r\nContent-Length: {declared}\r\nConnection: close\r\n\r\n",
                route.status
            );
            if stream.write_all(head.as_bytes()).is_err() || stream.write_all(prefix).is_err() {
                return;
            }
            let _ = stream.flush();
            for _ in 0..300 {
                std::thread::sleep(Duration::from_millis(100));
                if stream.write_all(b" ").is_err() || stream.flush().is_err() {
                    return;
                }
            }
        }
    }
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_namespace = NS.to_owned();
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "h1-test")
}

// ===========================================================================
// §1 Status.reason — only `^[A-Za-z]{1,64}$` is ever echoed
// ===========================================================================

fn api_err(code: u16, reason: &str) -> kube::Error {
    kube::Error::Api(Box::new(kube::core::Status {
        status: None,
        code,
        message: format!("{MARKER} must not leak"),
        metadata: None,
        reason: reason.into(),
        details: None,
    }))
}

#[test]
fn status_reason_token_accepts_only_short_ascii_letter_tokens() {
    assert_eq!(MAX_STATUS_REASON_LEN, 64);
    let max = "A".repeat(64);
    for ok in [
        "Forbidden",
        "NotFound",
        "Expired",
        "BadRequest",
        "a",
        max.as_str(),
    ] {
        assert_eq!(status_reason_token(ok), Some(ok), "{ok:?} must be kept");
    }
    let too_long = "A".repeat(65);
    let huge = "A".repeat(1024 * 1024);
    for bad in [
        "",
        "Not Found",
        "Forbidden1",
        "Forbidden.",
        "Failed to parse error data",
        MARKER,
        "Forbidden\u{202E}gpj.exe",
        "\u{200B}Forbidden",
        "Forbidden\u{1b}[2J",
        "Forb\u{ed}dden",
        "Ｆorbidden",
        too_long.as_str(),
        huge.as_str(),
    ] {
        assert_eq!(
            status_reason_token(bad),
            None,
            "{:?} must be rejected",
            bad.chars().take(40).collect::<String>()
        );
    }
}

#[test]
fn map_kube_error_echoes_only_valid_reason_tokens() {
    let e = map_kube_error(&api_err(403, "Forbidden"), "list", "pods", Some(NS));
    assert_eq!(k8s_parts(&e).1, "Forbidden");

    let huge = "A".repeat(1024 * 1024);
    let cases: Vec<(u16, String)> = vec![
        (403, MARKER.to_owned()),
        (403, format!("Forbidden\u{202E}{MARKER}")),
        (404, "Not\u{200B}Found".to_owned()),
        (409, "Failed to parse error data".to_owned()),
        (500, huge),
        (429, "A".repeat(65)),
    ];
    for (code, reason) in cases {
        let e = map_kube_error(&api_err(code, &reason), "list", "pods", Some(NS));
        let (_, got, hint) = k8s_parts(&e);
        assert_eq!(got, format!("http {code}"), "code {code}");
        let shown = e.to_string();
        assert!(!shown.contains(MARKER), "marker leaked: {shown}");
        assert!(!shown.contains('\u{202E}') && !shown.contains('\u{200B}'));
        assert!(
            shown.len() < 2048,
            "message must stay short ({} bytes)",
            shown.len()
        );
        assert!(!hint.is_empty());
    }
}

#[test]
fn decode_errors_never_echo_body_fragments() {
    // serde_json quotes offending string values in its messages; kube wraps a
    // body decode failure (e.g. `Api::get`) as `Error::SerdeError`.
    let serde_err = serde_json::from_str::<u32>(&format!("\"{MARKER}\"")).expect_err("a string is not a u32");
    let e = map_kube_error(&kube::Error::SerdeError(serde_err), "get", "pods", Some(NS));
    let (code, reason, hint) = k8s_parts(&e);
    assert_eq!(code, K8sErrorCode::Unknown);
    assert_eq!(reason, "invalid response");
    assert!(!hint.is_empty());
    assert!(!e.to_string().contains(MARKER), "{e}");
}

fn certs_discovery() -> ClusterDiscovery {
    ClusterDiscovery {
        resources: vec![ApiResourceInfo {
            group: "cert-manager.io".into(),
            version: "v1".into(),
            resource: "certificates".into(),
            kind: "Certificate".into(),
            singular: "certificate".into(),
            namespaced: true,
            verbs: vec!["get".into(), "list".into()],
            short_names: vec![],
            categories: vec![],
            preferred: true,
        }],
        stale_group_versions: vec![],
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-12T10:00:00Z".into(),
    }
}

fn certs_request() -> TableListRequest {
    TableListRequest {
        cluster_id: "h1".into(),
        group: "cert-manager.io".into(),
        version: "v1".into(),
        resource: "certificates".into(),
        namespace: Some(NS.into()),
        ..Default::default()
    }
}

#[tokio::test]
async fn table_gone_reason_is_a_token_or_expired() {
    let port = serve(vec![route(
        CERTS_PATH,
        "410 Gone",
        &status_body(410, &format!("Expired\u{202E}{MARKER}")),
    )]);
    let conn = conn_for(port);
    let err = tokio::time::timeout(
        BOUND,
        list_table(
            &conn,
            &certs_discovery(),
            &certs_request(),
            Duration::from_secs(5),
        ),
    )
    .await
    .expect("bounded")
    .expect_err("410 is an error");
    let (code, reason, _) = k8s_parts(&err);
    assert_eq!(code, K8sErrorCode::Gone);
    assert_eq!(reason, "Expired", "invalid 410 reason → static `Expired`");
    assert!(!err.to_string().contains(MARKER));
}

#[tokio::test]
async fn table_and_events_errors_never_echo_an_invalid_reason() {
    let port = serve(vec![
        route(
            CERTS_PATH,
            "403 Forbidden",
            &status_body(403, &format!("Forbidden {MARKER}")),
        ),
        route(
            EVENTS_PATH,
            "403 Forbidden",
            &status_body(403, &format!("Forbidden\u{2066}{MARKER}")),
        ),
    ]);
    let conn = conn_for(port);
    let err = tokio::time::timeout(
        BOUND,
        list_table(
            &conn,
            &certs_discovery(),
            &certs_request(),
            Duration::from_secs(5),
        ),
    )
    .await
    .expect("bounded")
    .expect_err("403");
    assert_eq!(k8s_parts(&err).1, "http 403");
    assert!(!err.to_string().contains(MARKER));

    let err = tokio::time::timeout(BOUND, pod_events(&conn, NS, POD, Duration::from_secs(5)))
        .await
        .expect("bounded")
        .expect_err("403");
    assert_eq!(k8s_parts(&err).1, "http 403");
    assert!(!err.to_string().contains(MARKER));
}

// ===========================================================================
// §2 Decode amplification — metrics (bounded `items` / `containers`, narrow usage)
// ===========================================================================

fn fresh_ts() -> String {
    Timestamp::now().to_string()
}

fn mitem(name: &str, ts: &str, containers: Value) -> Value {
    json!({
        "metadata": { "name": name, "namespace": NS },
        "timestamp": ts, "window": "15s", "containers": containers
    })
}

fn usage(cpu: &str, mem: &str) -> Value {
    json!({ "cpu": cpu, "memory": mem })
}

async fn list_from(body: &Value) -> k8x_kube::metrics::PodUsageList {
    let port = serve(vec![route(METRICS_LIST_PATH, "200 OK", body)]);
    let conn = conn_for(port);
    tokio::time::timeout(BOUND, pod_usage_list(&conn, Some(NS), None, USAGE_TIMEOUT))
        .await
        .expect("bounded")
        .expect("a list never fails after validation")
}

#[tokio::test]
async fn metrics_list_items_beyond_the_cap_are_skipped_not_decoded() {
    // The element after the cap is not even a PodMetrics object: it must be
    // drained with `IgnoredAny`, never decoded (today: whole list invalid).
    let mut items = vec![mitem(
        POD,
        &fresh_ts(),
        json!([{ "name": "app", "usage": usage("5m", "1Mi") }]),
    )];
    items.extend(std::iter::repeat_n(json!({}), MAX_POD_METRICS_ITEMS - 1));
    items.push(json!(42));
    let list = list_from(&json!({ "kind": "PodMetricsList", "items": items })).await;
    assert_eq!(list.state, MetricsListState::Available, "{:?}", list.state);
    assert!(list.truncated, "more than MAX_POD_METRICS_ITEMS served");
    assert_eq!(list.items.len(), 1, "nameless items are dropped");
    assert_eq!(list.items[0].name, POD);
}

#[tokio::test]
async fn metrics_list_item_with_too_many_containers_is_invalid_but_the_list_survives() {
    let mut containers = vec![json!({ "name": "app", "usage": usage("5m", "1Mi") })];
    containers.extend(std::iter::repeat_n(json!({}), MAX_SAMPLE_CONTAINERS));
    containers.push(json!(42));
    let items = vec![
        mitem(
            POD,
            &fresh_ts(),
            json!([{ "name": "app", "usage": usage("5m", "1Mi") }]),
        ),
        mitem("web-2", &fresh_ts(), Value::Array(containers)),
    ];
    let list = list_from(&json!({ "kind": "PodMetricsList", "items": items })).await;
    assert_eq!(list.state, MetricsListState::Available, "{:?}", list.state);
    assert!(!list.truncated);
    let ok = list.items.iter().find(|i| i.name == POD).expect("web-1 kept");
    assert!(matches!(ok.sample, MetricsSample::Available { .. }));
    let bad = list.items.iter().find(|i| i.name == "web-2").expect("web-2 kept");
    assert!(
        matches!(
            bad.sample,
            MetricsSample::Unavailable {
                reason: UnavailableReason::InvalidResponse,
                ..
            }
        ),
        "{:?}",
        bad.sample
    );
    assert_eq!(bad.usage, ResourceAmounts::default(), "never a partial sum");
}

#[test]
fn metrics_sample_containers_are_capped_during_decode() {
    let containers: Vec<Value> = (0..MAX_SAMPLE_CONTAINERS + 44)
        .map(|i| json!({ "name": format!("c{i}"), "usage": usage("1m", "1Ki") }))
        .collect();
    let m: PodMetrics = serde_json::from_value(sample_json("2026-11-12T09:59:30Z", Value::Array(containers)))
        .expect("decodes");
    assert_eq!(m.containers.len(), MAX_SAMPLE_CONTAINERS);
    assert!(m.containers_truncated);
    let u = pod_usage_of(&pod(), Ok(&m), now());
    assert!(
        matches!(
            u.sample,
            MetricsSample::Unavailable {
                reason: UnavailableReason::InvalidResponse,
                ..
            }
        ),
        "{:?}",
        u.sample
    );
    assert_eq!(u.total.usage, ResourceAmounts::default());

    // Exactly the cap is a complete sample.
    let containers: Vec<Value> = (0..MAX_SAMPLE_CONTAINERS)
        .map(|i| json!({ "name": format!("c{i}"), "usage": usage("1m", "1Ki") }))
        .collect();
    let m: PodMetrics = serde_json::from_value(sample_json("2026-11-12T09:59:30Z", Value::Array(containers)))
        .expect("decodes");
    assert_eq!(m.containers.len(), MAX_SAMPLE_CONTAINERS);
    assert!(!m.containers_truncated);
}

#[test]
fn metrics_usage_reads_only_cpu_and_memory_of_any_shape() {
    // Other keys (any JSON type) are skipped; a non-string cpu/memory is
    // "present but unparseable" (→ that figure unknown, L1).
    let item = mitem(
        POD,
        "2026-11-12T09:59:30Z",
        json!([
            { "name": "app", "usage": { "cpu": "100m", "memory": "1Mi", "nvidia.com/gpu": { "x": [1, 2] }, "n": 7 } },
            { "name": "side", "usage": { "cpu": 5, "memory": "2Mi" } }
        ]),
    );
    let m: PodMetrics = serde_json::from_value(item).expect("extra/odd usage keys never fail the decode");
    let s = usage_summary_of(&m, now()).expect("valid item");
    assert!(matches!(s.sample, MetricsSample::Available { .. }));
    assert_eq!(
        s.usage,
        ResourceAmounts {
            cpu_millis: None,
            memory_bytes: Some(3 * MI)
        }
    );
}

// ===========================================================================
// §5 Metrics LOWs — L1 unparseable → total None, L2 normalized ts, L3 future
// ===========================================================================

fn pod() -> Pod {
    serde_json::from_value(json!({
        "metadata": { "name": POD, "namespace": NS },
        "spec": { "containers": [
            { "name": "app", "resources": { "requests": { "cpu": "250m", "memory": "256Mi" } } },
            { "name": "proxy", "resources": { "requests": { "cpu": "100m", "memory": "64Mi" } } }
        ] },
        "status": { "phase": "Running", "startTime": "2026-11-12T09:00:00Z" }
    }))
    .expect("pod fixture")
}

fn sample_json(ts: &str, containers: Value) -> Value {
    json!({
        "kind": "PodMetrics", "apiVersion": "metrics.k8s.io/v1beta1",
        "metadata": { "name": POD, "namespace": NS },
        "timestamp": ts, "window": "15s", "containers": containers
    })
}

fn sample(ts: &str, containers: Value) -> PodMetrics {
    serde_json::from_value(sample_json(ts, containers)).expect("metrics fixture")
}

fn amounts(cpu: Option<u64>, mem: Option<u64>) -> ResourceAmounts {
    ResourceAmounts {
        cpu_millis: cpu,
        memory_bytes: mem,
    }
}

#[test]
fn l1_present_but_unparseable_quantity_makes_the_total_unknown() {
    let m = sample(
        "2026-11-12T09:59:30Z",
        json!([
            { "name": "app", "usage": usage("lots", "128Mi") },
            { "name": "proxy", "usage": usage("10m", "32Mi") }
        ]),
    );
    let u = pod_usage_of(&pod(), Ok(&m), now());
    assert_eq!(u.containers[0].figures.usage, amounts(None, Some(128 * MI)));
    assert_eq!(
        u.total.usage,
        amounts(None, Some(160 * MI)),
        "a partial CPU sum would under-report"
    );
    assert_eq!(u.total.pct_of_request.cpu, None);
    assert_eq!(u.total.pct_of_request.memory, Some(50));

    // A sample container without the key is "present, figure unknown" too.
    let m = sample(
        "2026-11-12T09:59:30Z",
        json!([
            { "name": "app", "usage": { "memory": "128Mi" } },
            { "name": "proxy", "usage": usage("10m", "32Mi") }
        ]),
    );
    assert_eq!(
        pod_usage_of(&pod(), Ok(&m), now()).total.usage,
        amounts(None, Some(160 * MI))
    );

    // Non-string quantity → unparseable (and never a decode failure).
    let m = sample(
        "2026-11-12T09:59:30Z",
        json!([
            { "name": "app", "usage": { "cpu": 5, "memory": "128Mi" } },
            { "name": "proxy", "usage": usage("10m", "32Mi") }
        ]),
    );
    assert_eq!(
        pod_usage_of(&pod(), Ok(&m), now()).total.usage,
        amounts(None, Some(160 * MI))
    );

    // List rows follow the same rule.
    let s = usage_summary_of(&m, now()).expect("valid item");
    assert_eq!(s.usage, amounts(None, Some(160 * MI)));
}

#[test]
fn regression_l1_container_absent_from_the_sample_still_sums_the_others() {
    // Frozen CS-17 semantics: rows absent from the sample contribute nothing.
    let m = sample(
        "2026-11-12T09:59:30Z",
        json!([{ "name": "proxy", "usage": usage("10m", "32Mi") }]),
    );
    let u = pod_usage_of(&pod(), Ok(&m), now());
    assert_eq!(u.total.usage, amounts(Some(10), Some(32 * MI)));
}

#[test]
fn l2_sample_timestamp_is_returned_normalized() {
    let containers = json!([{ "name": "app", "usage": usage("10m", "32Mi") }]);
    for (raw, normalized, age) in [
        ("2026-11-12T16:59:30+07:00", "2026-11-12T09:59:30Z", 30),
        ("2026-11-12T09:59:30.500Z", "2026-11-12T09:59:30.5Z", 30),
        ("2026-11-12T09:59:30.000000000Z", "2026-11-12T09:59:30Z", 30),
    ] {
        let m = sample(raw, containers.clone());
        let expected = MetricsSample::Available {
            timestamp: normalized.to_owned(),
            window_secs: Some(15),
            age_secs: age,
        };
        assert_eq!(pod_usage_of(&pod(), Ok(&m), now()).sample, expected, "{raw}");
        assert_eq!(
            usage_summary_of(&m, now()).expect("valid").sample,
            expected,
            "{raw}"
        );
    }
}

#[test]
fn l3_far_future_sample_is_invalid_response() {
    let containers = json!([{ "name": "app", "usage": usage("10m", "32Mi") }]);
    // > STALE_AFTER_SECS ahead of `now` → a broken clock or a forged sample.
    let m = sample("2026-11-12T10:05:01Z", containers.clone());
    let u = pod_usage_of(&pod(), Ok(&m), now());
    assert!(
        matches!(
            u.sample,
            MetricsSample::Unavailable {
                reason: UnavailableReason::InvalidResponse,
                ..
            }
        ),
        "{:?}",
        u.sample
    );
    assert_eq!(u.total.usage, ResourceAmounts::default());
    let s = usage_summary_of(&m, now()).expect("kept");
    assert!(matches!(
        s.sample,
        MetricsSample::Unavailable {
            reason: UnavailableReason::InvalidResponse,
            ..
        }
    ));

    // Exactly STALE_AFTER_SECS ahead is still clock skew: age 0.
    let m = sample("2026-11-12T10:05:00Z", containers);
    assert!(matches!(
        pod_usage_of(&pod(), Ok(&m), now()).sample,
        MetricsSample::Available { age_secs: 0, .. }
    ));
}

// ===========================================================================
// §2 Decode amplification — table cells (capped writer, never a Value)
// ===========================================================================

mod lazy {
    //! A synthetic serde `Deserializer`: a JSON-like array of `n` zeros that
    //! exists only lazily (no input bytes). It counts how each element is
    //! requested, so a test can prove elements past the cap are drained with
    //! `IgnoredAny` instead of being materialised.

    use std::cell::Cell;
    use std::fmt;

    use serde::de::{self, DeserializeSeed, Deserializer, SeqAccess, Visitor};

    #[derive(Debug)]
    pub struct LazyError(String);

    impl fmt::Display for LazyError {
        fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
            f.write_str(&self.0)
        }
    }

    impl std::error::Error for LazyError {}

    impl de::Error for LazyError {
        fn custom<T: fmt::Display>(msg: T) -> Self {
            LazyError(msg.to_string())
        }
    }

    #[derive(Default)]
    pub struct Counts {
        /// Elements requested through `deserialize_any` (materialised).
        pub any: Cell<u64>,
        /// Elements requested through `deserialize_ignored_any` (drained).
        pub ignored: Cell<u64>,
    }

    pub struct LazyZeros<'a> {
        pub n: u64,
        pub counts: &'a Counts,
    }

    impl<'de> Deserializer<'de> for LazyZeros<'_> {
        type Error = LazyError;

        fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, LazyError> {
            visitor.visit_seq(Seq {
                left: self.n,
                counts: self.counts,
            })
        }

        fn deserialize_option<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, LazyError> {
            visitor.visit_some(self)
        }

        serde::forward_to_deserialize_any! {
            bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string
            bytes byte_buf unit unit_struct newtype_struct seq tuple
            tuple_struct map struct enum identifier ignored_any
        }
    }

    struct Seq<'a> {
        left: u64,
        counts: &'a Counts,
    }

    impl<'de> SeqAccess<'de> for Seq<'_> {
        type Error = LazyError;

        fn next_element_seed<T: DeserializeSeed<'de>>(
            &mut self,
            seed: T,
        ) -> Result<Option<T::Value>, LazyError> {
            if self.left == 0 {
                return Ok(None);
            }
            self.left -= 1;
            seed.deserialize(Zero { counts: self.counts }).map(Some)
        }
    }

    struct Zero<'a> {
        counts: &'a Counts,
    }

    impl<'de> Deserializer<'de> for Zero<'_> {
        type Error = LazyError;

        fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, LazyError> {
            self.counts.any.set(self.counts.any.get() + 1);
            visitor.visit_u64(0)
        }

        fn deserialize_ignored_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, LazyError> {
            self.counts.ignored.set(self.counts.ignored.get() + 1);
            visitor.visit_unit()
        }

        serde::forward_to_deserialize_any! {
            bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string
            bytes byte_buf option unit unit_struct newtype_struct seq tuple
            tuple_struct map struct enum identifier
        }
    }
}

#[test]
fn table_cell_is_decoded_by_a_capped_writer_that_drains_past_the_cap() {
    use serde::Deserialize as _;
    let counts = lazy::Counts::default();
    let n: u64 = 1_000_000;
    let cell = TableCell::deserialize(lazy::LazyZeros { n, counts: &counts }).expect("cell decodes");
    let expected = cell_text(&Value::Array(vec![json!(0); 1000]), MAX_CELL_CHARS);
    assert_eq!(cell.0, expected, "same text as cell_text");
    assert_eq!(
        counts.any.get() + counts.ignored.get(),
        n,
        "every element consumed exactly once"
    );
    assert!(
        counts.any.get() <= MAX_CELL_CHARS as u64,
        "elements past the cap must be drained with IgnoredAny, not materialised ({} were)",
        counts.any.get()
    );
}

#[test]
fn regression_table_cell_matches_cell_text_for_every_json_shape() {
    let long_str = format!("\"{}\"", "é".repeat(300));
    let long_arr = format!("[{}]", vec!["\"ab\""; 200].join(","));
    let corpus = [
        "null",
        "\"Running\"",
        "\"a\\tb\\nc\"",
        "\"x\\u001by\\u202ez\"",
        "\"q\\\"uote\\\\ slash\"",
        "\"Đang chạy ✓ 🚀\"",
        "3",
        "-1",
        "2.5",
        "1e21",
        "-0.0",
        "18446744073709551615",
        "-9223372036854775808",
        "true",
        "false",
        "[]",
        "{}",
        "[\"a\",\"b\"]",
        "{\"k\":1}",
        "{\"a\":1,\"b\":[1,{\"c\":null,\"d\":\"\\u0007\"}],\"e\":true}",
        "[[1,[2,[3]]],{\"x\":[]}]",
        "[\"\\u202e\",\"tab\\there\"]",
        long_str.as_str(),
        long_arr.as_str(),
    ];
    for src in corpus {
        let cell: TableCell = serde_json::from_str(src).expect("cell");
        let value: Value = serde_json::from_str(src).expect("value");
        assert_eq!(cell.0, cell_text(&value, MAX_CELL_CHARS), "{src}");
    }
}

fn table_plan() -> TablePlan {
    TablePlan {
        path: CERTS_PATH.into(),
        gvr: "cert-manager.io/v1/certificates".into(),
        namespaced: true,
        namespace: Some(NS.into()),
    }
}

fn table_body(priority: &str, cell: &str, remaining: &str) -> Vec<u8> {
    format!(
        "{{\"kind\":\"Table\",\"apiVersion\":\"meta.k8s.io/v1\",\
         \"metadata\":{{\"resourceVersion\":\"7\",\"remainingItemCount\":{remaining}}},\
         \"columnDefinitions\":[{{\"name\":\"Name\",\"type\":\"string\",\"format\":\"name\",\"priority\":{priority},\"description\":\"d\"}}],\
         \"rows\":[{{\"cells\":[{cell}],\"object\":{{\"metadata\":{{\"name\":\"a\",\"namespace\":\"shop\",\"uid\":\"u1\"}}}}}}]}}"
    )
    .into_bytes()
}

#[test]
fn regression_hostile_table_cells_and_numbers_under_the_cap() {
    // [0 × 2M] in one cell (~4 MiB, under MAX_TABLE_BYTES): capped text only.
    let zeros = format!("[{}0]", "0,".repeat(2_000_000));
    let page = parse_table(&table_body("0", &zeros, "1"), &table_plan(), "h1", 500).expect("page");
    let expected = cell_text(&Value::Array(vec![json!(0); 1000]), MAX_CELL_CHARS);
    assert_eq!(page.rows[0].cells[0], expected);

    // `priority`: integers saturate into u32; anything else (incl. huge
    // arrays, strings, floats, negatives) is 0 — never a page failure.
    let huge = format!("[{}0]", "0,".repeat(1_000_000));
    for (src, want) in [
        ("7", 7u32),
        ("-1", 0),
        ("1000000000000", u32::MAX),
        ("1.5", 0),
        ("1e12", 0),
        ("\"7\"", 0),
        ("null", 0),
        ("{\"a\":1}", 0),
        (huge.as_str(), 0),
    ] {
        let page = parse_table(&table_body(src, "\"x\"", "1"), &table_plan(), "h1", 500).expect("page");
        assert_eq!(
            page.columns[0].priority,
            want,
            "priority {}",
            &src[..src.len().min(20)]
        );
    }

    // `remainingItemCount`: non-negative integers saturate; else None.
    for (src, want) in [
        ("5", Some(5u32)),
        ("-1", None),
        ("1099511627776", Some(u32::MAX)),
        ("1e3", None),
        ("\"5\"", None),
        ("null", None),
        (huge.as_str(), None),
    ] {
        let page = parse_table(&table_body("0", "\"x\"", src), &table_plan(), "h1", 500).expect("page");
        assert_eq!(
            page.remaining_item_count,
            want,
            "remaining {}",
            &src[..src.len().min(20)]
        );
    }
}

// ===========================================================================
// §2 Decode amplification — discovery (narrow, lenient, bounded entries)
// ===========================================================================

fn fetched() -> Timestamp {
    "2026-11-12T10:00:00Z".parse().expect("valid ts")
}

const CORE_DOC: &str = "{\"kind\":\"APIGroupDiscoveryList\",\"apiVersion\":\"apidiscovery.k8s.io/v2\",\"items\":[{\"metadata\":{},\"versions\":[{\"version\":\"v1\",\"resources\":[{\"resource\":\"pods\",\"responseKind\":{\"kind\":\"Pod\"},\"scope\":\"Namespaced\",\"verbs\":[\"get\",\"list\"]}]}]}]}";

fn apis_doc_with(resource_json: &str) -> Vec<u8> {
    format!(
        "{{\"kind\":\"APIGroupDiscoveryList\",\"items\":[{{\"metadata\":{{\"name\":\"example.com\"}},\
         \"versions\":[{{\"version\":\"v1\",\"resources\":[{resource_json}]}}]}}]}}"
    )
    .into_bytes()
}

#[test]
fn regression_hostile_discovery_entries_under_the_cap() {
    // Huge non-string `verbs`, a huge `shortNames`, and a huge unknown field —
    // one entry each; the entry still normalizes exactly as before.
    let verbs = format!("[{}\"list\"]", "0,".repeat(1_000_000));
    let short_names = format!(
        "[{}]",
        (0..100_000)
            .map(|i| format!("\"s{i}\""))
            .collect::<Vec<_>>()
            .join(",")
    );
    let junk = format!("[{}0]", "[0],".repeat(500_000));
    let entry = format!(
        "{{\"resource\":\"widgets\",\"responseKind\":{{\"kind\":\"Widget\"}},\"scope\":\"Cluster\",\
         \"verbs\":{verbs},\"shortNames\":{short_names},\"x-junk\":{junk}}}"
    );
    let d = parse_aggregated(CORE_DOC.as_bytes(), &apis_doc_with(&entry), fetched()).expect("parses");
    let w = d
        .resources
        .iter()
        .find(|r| r.resource == "widgets")
        .expect("widgets kept");
    assert_eq!(w.verbs, vec!["list".to_owned()]);
    assert_eq!(w.short_names.len(), 16);
    assert_eq!(w.short_names[0], "s0");
    assert!(!w.namespaced);

    // A mistyped field drops just that entry (counted), never the document.
    let entries =
        format!("{{\"resource\":5,\"responseKind\":{{\"kind\":\"Bad\"}},\"scope\":\"Cluster\"}},{entry}");
    let d = parse_aggregated(CORE_DOC.as_bytes(), &apis_doc_with(&entries), fetched()).expect("parses");
    assert_eq!(d.skipped, 1);
    assert!(d.resources.iter().any(|r| r.resource == "widgets"));
}

#[test]
fn regression_discovery_out_of_order_fields_are_still_parsed() {
    // Real servers emit `kind` / `metadata` / `version` first, but JSON key
    // order is free (and `serde_json::Value` fixtures sort keys): every
    // out-of-order path must keep working without a `Value` buffer.
    let apis = b"{\"items\":[{\"versions\":[{\"resources\":[{\"verbs\":[\"list\"],\"scope\":\"Namespaced\",\
        \"responseKind\":{\"kind\":\"Widget\"},\"resource\":\"widgets\"}],\"version\":\"v1\"}],\
        \"metadata\":{\"name\":\"example.com\"}}],\"kind\":\"APIGroupDiscoveryList\"}";
    let d = parse_aggregated(CORE_DOC.as_bytes(), apis, fetched()).expect("parses");
    let w = d
        .resources
        .iter()
        .find(|r| r.resource == "widgets")
        .expect("widgets");
    assert_eq!(w.group, "example.com");
    assert_eq!(w.version, "v1");
    assert!(w.preferred);

    // `items` before a legacy `kind`: unsupported (not invalid), whatever the
    // shape of `items`.
    for doc in [
        "{\"items\":5,\"kind\":\"APIVersions\"}",
        "{\"items\":[{\"versions\":7}],\"kind\":\"APIGroupList\"}",
    ] {
        let err = parse_aggregated(CORE_DOC.as_bytes(), doc.as_bytes(), fetched()).expect_err("legacy");
        assert_eq!(k8s_parts(&err).1, "aggregated discovery unsupported", "{doc}");
    }
}

#[test]
fn forced_discovery_refresh_is_throttled_per_cluster() {
    assert_eq!(DISCOVERY_MIN_FORCED_REFRESH, Duration::from_secs(10));
    let mut cache: DiscoveryCache<()> = DiscoveryCache::new(DISCOVERY_TTL, 4);
    let t0 = Instant::now();
    assert!(cache.try_force_refresh("prod", t0));
    assert!(!cache.try_force_refresh("prod", t0 + Duration::from_secs(1)));
    assert!(
        !cache.try_force_refresh("prod", t0 + Duration::from_millis(9_999)),
        "a denied attempt does not reset the window"
    );
    assert!(
        cache.try_force_refresh("dev", t0 + Duration::from_secs(1)),
        "per cluster"
    );
    assert!(cache.try_force_refresh("prod", t0 + DISCOVERY_MIN_FORCED_REFRESH));
    assert!(!cache.try_force_refresh("prod", t0 + DISCOVERY_MIN_FORCED_REFRESH + Duration::from_secs(1)));

    // Bounded: many ids never grow the throttle without limit, and a fresh
    // grant for a tracked id is still honoured afterwards.
    for i in 0..1000 {
        assert!(cache.try_force_refresh(&format!("c{i}"), t0 + Duration::from_secs(20)));
    }
    assert!(!cache.try_force_refresh("c999", t0 + Duration::from_secs(21)));
}

// ===========================================================================
// §2 Decode amplification — events (narrow struct, unread fields skipped)
// ===========================================================================

fn ev(name: &str, extra: &Value) -> Value {
    let mut base = json!({
        "metadata": { "name": name, "namespace": NS, "creationTimestamp": "2026-11-13T11:00:00Z" },
        "involvedObject": { "kind": "Pod", "name": POD, "namespace": NS, "apiVersion": "v1" },
        "type": "Warning", "reason": "BackOff", "message": "Back-off restarting failed container",
        "count": 3,
        "firstTimestamp": "2026-11-13T11:50:00Z", "lastTimestamp": "2026-11-13T11:55:00Z",
        "source": { "component": "kubelet", "host": "worker-2" }
    });
    if let (Some(b), Some(e)) = (base.as_object_mut(), extra.as_object()) {
        for (k, v) in e {
            b.insert(k.clone(), v.clone());
        }
    }
    base
}

fn event_list(items: Vec<Value>) -> Value {
    json!({ "apiVersion": "v1", "kind": "EventList", "metadata": {}, "items": items })
}

async fn events_from(body: &Value) -> Result<k8x_kube::events::ResourceEvents, K8xError> {
    let port = serve(vec![route(EVENTS_PATH, "200 OK", body)]);
    let conn = conn_for(port);
    tokio::time::timeout(BOUND, pod_events(&conn, NS, POD, Duration::from_secs(5)))
        .await
        .expect("bounded")
}

#[tokio::test]
async fn events_decode_skips_fields_it_never_reads() {
    // Fields the reduction never reads are skipped with `IgnoredAny`: a
    // mistyped/huge `managedFields`, labels, `related` or `involvedObject.uid`
    // must not fail (today the full `Event` is decoded → invalid response).
    let mut managed = ev("e1", &json!({}));
    managed["metadata"]["managedFields"] = json!(42);
    managed["metadata"]["labels"] = json!([1, 2]);
    let mut related = ev("e2", &json!({ "related": "not-an-object" }));
    related["involvedObject"]["uid"] = json!(5);
    let r = events_from(&event_list(vec![managed, related]))
        .await
        .expect("decodes");
    assert_eq!(r.events.len(), 2);
    assert!(!r.truncated);
    assert_eq!(r.events[0].reason.as_deref(), Some("BackOff"));
    assert_eq!(r.events[0].count, 3);
    assert_eq!(r.events[0].source.as_deref(), Some("kubelet, worker-2"));
}

#[tokio::test]
async fn regression_events_fetch_cap_and_list_identity() {
    // > MAX_EVENTS_FETCH items served → truncated, at most MAX_EVENTS kept.
    let items: Vec<Value> = (0..=MAX_EVENTS_FETCH)
        .map(|i| ev(&format!("e{i}"), &json!({})))
        .collect();
    let r = events_from(&event_list(items)).await.expect("decodes");
    assert!(r.truncated);
    assert_eq!(r.events.len(), MAX_EVENTS);

    // apiVersion / kind mismatch → static invalid response.
    let mut wrong = event_list(vec![ev("e1", &json!({}))]);
    wrong["apiVersion"] = json!("v2");
    let err = events_from(&wrong).await.expect_err("wrong apiVersion");
    assert_eq!(k8s_parts(&err).1, "invalid events response");
    let mut wrong = event_list(vec![ev("e1", &json!({}))]);
    wrong["kind"] = json!("PodList");
    let err = events_from(&wrong).await.expect_err("wrong kind");
    assert_eq!(k8s_parts(&err).1, "invalid events response");
}

// ===========================================================================
// §3 Shared display sanitizer (describe / table / events)
// ===========================================================================

/// Every char the shared policy turns into U+FFFD (design.md §3).
fn neutralized_corpus() -> Vec<char> {
    let mut v = vec![
        '\u{0}',
        '\u{1b}',
        '\u{7f}',
        '\u{80}',
        '\u{9f}', // C0 / DEL / C1
        '\u{061C}',
        '\u{200E}',
        '\u{200F}',
        '\u{202A}',
        '\u{202E}',
        '\u{2066}',
        '\u{2069}', // bidi
        '\u{00AD}',
        '\u{034F}',
        '\u{115F}',
        '\u{1160}',
        '\u{180E}',
        '\u{200B}',
        '\u{200C}',
        '\u{200D}',
        '\u{2060}',
        '\u{2063}',
        '\u{2064}',
        '\u{3164}',
        '\u{FEFF}',
        '\u{FFA0}', // invisible
        '\u{FE00}',
        '\u{FE0F}',
        '\u{E0100}',
        '\u{E01EF}', // variation selectors
        '\u{E0000}',
        '\u{E0001}',
        '\u{E0020}',
        '\u{E0041}',
        '\u{E007F}', // tags
    ];
    v.extend('\u{206A}'..='\u{206F}');
    v
}

#[test]
fn shared_sanitizer_neutralizes_invisible_and_control_characters() {
    assert_eq!(REPLACEMENT_CHAR, '\u{FFFD}');
    for c in neutralized_corpus() {
        assert_eq!(neutralize_char(c), REPLACEMENT_CHAR, "U+{:04X}", c as u32);
    }
    for c in ['\t', '\n', '\r', '\u{2028}', '\u{2029}'] {
        assert_eq!(neutralize_char(c), ' ', "U+{:04X} is a line break", c as u32);
    }
    for c in [
        'a',
        'Z',
        '0',
        ' ',
        '-',
        'é',
        'Đ',
        '日',
        '✓',
        '🚀',
        '\u{1F600}',
        '\u{2070}',
        '\u{FE10}',
        '\u{E0080}',
        '\u{E01F0}',
        '\u{2027}',
        '\u{202F}',
    ] {
        assert_eq!(neutralize_char(c), c, "U+{:04X} must be kept", c as u32);
    }
    assert_eq!(
        sanitize_display("ki\u{200B}ll\u{E0041}\u{E0042} 🚀\na"),
        "ki\u{FFFD}ll\u{FFFD}\u{FFFD} 🚀 a"
    );
}

#[test]
fn describe_table_and_events_apply_the_same_character_policy() {
    let neutralized = neutralized_corpus();
    for c in neutralized
        .iter()
        .copied()
        .chain(['\t', '\n', '\u{2028}', '\u{2029}', 'é', '🚀'])
    {
        let input = format!("a{c}b");
        // Expected value is spelled out (not `neutralize_char`) so this test
        // does not depend on the shared helper being right.
        let mapped = if neutralized.contains(&c) {
            '\u{FFFD}'
        } else if matches!(c, '\t' | '\n' | '\u{2028}' | '\u{2029}') {
            ' '
        } else {
            c
        };
        let want = format!("a{mapped}b");
        let code = c as u32;
        assert_eq!(
            k8x_kube::describe::sanitize_text(&input, 100),
            want,
            "describe U+{code:04X}"
        );
        assert_eq!(k8x_kube::table::sanitize_text(&input), want, "table U+{code:04X}");
        assert_eq!(
            cell_text(&json!(input), MAX_CELL_CHARS).as_deref(),
            Some(want.as_str()),
            "cell U+{code:04X}"
        );
        assert_eq!(sanitize_event_text(&input, 100), want, "events U+{code:04X}");
    }
}

// ===========================================================================
// §5 Body-phase slow-loris — the timeout bounds the BODY read too
// ===========================================================================

async fn assert_bounded<T>(fut: impl std::future::Future<Output = T>) -> T {
    let start = Instant::now();
    let out = tokio::time::timeout(BOUND, fut).await.expect("must not hang");
    assert!(
        start.elapsed() < Duration::from_secs(5),
        "took {:?}",
        start.elapsed()
    );
    out
}

#[tokio::test]
async fn regression_slow_metrics_body_times_out() {
    let port = serve(vec![
        trickle_route(METRICS_POD_PATH, "200 OK", b"{\"kind\":\"PodMetrics\""),
        trickle_route(METRICS_LIST_PATH, "200 OK", b"{\"items\":["),
    ]);
    let conn = conn_for(port);
    let one = assert_bounded(fetch_pod_metrics(&conn, NS, POD, Duration::from_millis(500))).await;
    assert_eq!(one, Err(UnavailableReason::Timeout));
    let list = assert_bounded(pod_usage_list(&conn, Some(NS), None, Duration::from_millis(500)))
        .await
        .expect("list never errs after validation");
    assert!(
        matches!(
            list.state,
            MetricsListState::Unavailable {
                reason: UnavailableReason::Timeout,
                ..
            }
        ),
        "{:?}",
        list.state
    );
}

#[tokio::test]
async fn regression_slow_table_events_and_discovery_bodies_time_out() {
    let port = serve(vec![
        trickle_route(CERTS_PATH, "200 OK", b"{\"kind\":\"Table\""),
        trickle_route(EVENTS_PATH, "200 OK", b"{\"items\":["),
        trickle_route("/api", "200 OK", b"{\"kind\":"),
        raw_route(
            "/apis",
            "200 OK",
            b"{\"kind\":\"APIGroupDiscoveryList\",\"items\":[]}".to_vec(),
        ),
    ]);
    let conn = conn_for(port);
    let err = assert_bounded(list_table(
        &conn,
        &certs_discovery(),
        &certs_request(),
        Duration::from_millis(500),
    ))
    .await
    .expect_err("timeout");
    assert_eq!(k8s_parts(&err).1, "timeout");
    let err = assert_bounded(pod_events(&conn, NS, POD, Duration::from_millis(500)))
        .await
        .expect_err("timeout");
    assert_eq!(k8s_parts(&err).1, "timeout");
    let err = assert_bounded(discover(&conn, Duration::from_millis(500)))
        .await
        .expect_err("timeout");
    assert_eq!(k8s_parts(&err).1, "timeout");
}
