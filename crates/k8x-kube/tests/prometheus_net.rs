//! CS-32 network tests (slice 32-1) — `fetch_history` against a loopback fake
//! API server (openspec/changes/cs-32-metrics/tasks.md 32-1, written by the
//! implementer; the pure acceptance tests live in `tests/prometheus.rs`,
//! READ-ONLY).
//!
//! Covers: exactly ONE request per call whose request line is
//! `GET …/proxy/api/v1/query_range?query=…&start=…&end=…&step=…`; body over
//! `MAX_PROM_BODY_BYTES` → `unavailable{tooLarge}`; 401/403/404/503/400/422/500,
//! garbage, `status:error` with a marker, timeout → `Ok(unavailable{…})` with
//! the static hint; a hostile 4xx body is read ≤ 64 KiB and classified fast;
//! invalid selector / hostile `PromTarget` fields → `Err(IpcValidation)` with
//! ZERO requests; the marker never surfaces in JSON/Debug/hints/errors.
//!
//! design-review.md conditions pinned here (NEW tests only):
//! - C1: `PromTarget` struct fields with `/`, `..`, extra `:` (and a
//!   leading-zero port, C6) are re-validated before any path is built.
//! - C2: a hostile 4xx `Status` with matching `code` and the marker in
//!   `reason` + `details.*` maps ONLY through `classify_prom_error`; the
//!   marker is absent from `PromHistory` JSON, Debug and every error surface.
//!   (`IpcError` itself is a `k8x-app` type of slice 32-2; this crate pins the
//!   `K8xError` surfaces that `IpcError::from` will wrap.)
//! - C3: duplicate / out-of-order timestamps are dropped (strictly increasing
//!   kept points), both at decode level and through the full fetch path.
//!
//! Tracing capture: `k8x-kube` has no `tracing` dependency and this change
//! adds none (design.md: new dependencies NONE), so no subscriber can be
//! installed here. The prometheus path (`prometheus`, `fetch_capped`) contains
//! no log statements at all; the marker is asserted absent from every output
//! surface instead.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8s_openapi::jiff::Timestamp;
use k8x_core::K8xError;
use k8x_kube::client::ClusterConnection;
use k8x_kube::prometheus::{
    HistoryMetric, HistoryRequest, HistorySelector, HistoryState, HistoryWindow, MAX_PROM_BODY_BYTES,
    PromHistory, PromTarget, PromUnavailableReason, RangeParams, classify_prom_error, fetch_history,
    parse_query_range, parse_target, prom_hint,
};
use serde_json::{Value, json};

/// Marker carried by hostile bodies; must never surface in any output.
const MARKER: &str = "CS32-PROM-NET-MARKER";
/// The ONLY path k8x ever requests (design §1), query excluded.
const PROXY_PATH: &str =
    "/api/v1/namespaces/monitoring/services/prometheus-operated:9090/proxy/api/v1/query_range";
/// Outer bound so a regression can never hang the suite.
const BOUND: Duration = Duration::from_secs(20);
/// Caller budget of the happy-path / failure-classification tests.
const CALL_TIMEOUT: Duration = Duration::from_secs(6);
/// Short budget for the timeout tests.
const SHORT: Duration = Duration::from_millis(500);
/// A capped/timeout answer must arrive well before this.
const FAST: Duration = Duration::from_secs(3);

// ---------------------------------------------------------------------------
// Fake API server (path routing, request log) — same shape as node_metrics_net.rs
// ---------------------------------------------------------------------------

#[derive(Clone)]
enum Reply {
    Respond {
        status: &'static str,
        content_type: &'static str,
        body: Vec<u8>,
    },
    /// No answer at all (the caller's timeout must fire).
    Hang,
    /// `403` + `Content-Length: 64 MiB`; 256 KiB of junk at once, then the
    /// body stalls — a capped reader must classify on the HTTP status fast
    /// (error bodies are read ≤ 64 KiB, never drained).
    StalledForbidden,
}

fn json_reply(status: &'static str, body: &Value) -> Reply {
    Reply::Respond {
        status,
        content_type: "application/json",
        body: body.to_string().into_bytes(),
    }
}

struct Fake {
    port: u16,
    /// `"<METHOD> <path?query>"` per request.
    requests: Arc<Mutex<Vec<String>>>,
}

/// Routes on the exact path (query ignored); unknown paths → plain-text 404.
fn fake_api(routes: Vec<(&'static str, Reply)>) -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&requests);
    let routes = Arc::new(routes);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let log = Arc::clone(&log);
            let routes = Arc::clone(&routes);
            std::thread::spawn(move || serve(stream, &log, &routes));
        }
    });
    Fake { port, requests }
}

fn serve(mut stream: TcpStream, log: &Mutex<Vec<String>>, routes: &[(&'static str, Reply)]) {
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
    let first = text.lines().next().unwrap_or_default().to_owned();
    let mut parts = first.split(' ');
    let method = parts.next().unwrap_or_default().to_owned();
    let target = parts.next().unwrap_or_default().to_owned();
    log.lock().expect("lock").push(format!("{method} {target}"));
    let path = target.split('?').next().unwrap_or_default();
    let reply = routes
        .iter()
        .find(|(p, _)| *p == path)
        .map(|(_, r)| r.clone())
        .unwrap_or(Reply::Respond {
            status: "404 Not Found",
            content_type: "text/plain",
            body: b"404 page not found".to_vec(),
        });
    match reply {
        Reply::Hang => {
            std::thread::sleep(Duration::from_secs(30));
        }
        Reply::StalledForbidden => {
            let head = format!(
                "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                64 * 1024 * 1024
            );
            if stream.write_all(head.as_bytes()).is_err()
                || stream.write_all(&vec![b'x'; 256 * 1024]).is_err()
            {
                return;
            }
            let _ = stream.flush();
            std::thread::sleep(Duration::from_secs(30));
        }
        Reply::Respond {
            status,
            content_type,
            body,
        } => {
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                body.len()
            );
            let _ = stream.write_all(head.as_bytes());
            let _ = stream.write_all(&body);
            let _ = stream.flush();
        }
    }
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    // Mirror production (`auth::connect_kubeconfig`): no kube default retry —
    // a 503 must surface at once, not after backed-off retries.
    let mut config = kube::Config::new(uri);
    config.default_retry = false;
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "prometheus-net-test")
}

fn requests_of(fake: &Fake) -> Vec<String> {
    fake.requests.lock().expect("lock").clone()
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn target() -> PromTarget {
    parse_target("monitoring/prometheus-operated:9090").expect("valid target")
}

fn request() -> HistoryRequest {
    HistoryRequest {
        selector: HistorySelector {
            namespace: "shop".to_owned(),
            pods: vec!["web-0".to_owned()],
        },
        metric: HistoryMetric::CpuUsage,
        window: HistoryWindow::H1,
    }
}

/// A success matrix with one `app` series; points are `(ts, value)` pairs.
fn matrix_body(points: &[(Value, &str)]) -> Value {
    json!({
        "status": "success",
        "data": {
            "resultType": "matrix",
            "result": [{
                "metric": { "container": "app", "pod": "web-0", "instance": MARKER },
                "values": points.iter().map(|(t, v)| json!([t, v])).collect::<Vec<_>>(),
            }]
        }
    })
}

/// Points relative to the real clock (`fetch_history` uses `Timestamp::now()`);
/// 60/45/30 s ago sit inside every computed 1 h window.
fn happy_points() -> Vec<(Value, &'static str)> {
    let now = Timestamp::now().as_second();
    vec![
        (json!(now - 60), "0.25"),
        (json!(now - 45), "0.5"),
        (json!(now - 30), "1"),
    ]
}

/// A hostile kube `Status`: matching `code`, marker in `message`, `reason`
/// and every `details` field (C2). Only the HTTP status may be used.
fn hostile_status_body(code: u16) -> Value {
    json!({
        "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "code": code,
        "reason": MARKER,
        "message": format!("{MARKER} must never surface"),
        "details": {
            "group": MARKER, "kind": MARKER, "name": MARKER,
            "causes": [{ "reason": MARKER, "message": MARKER, "field": MARKER }]
        }
    })
}

/// The marker must not appear in ANY output surface of the payload.
fn assert_no_marker(h: &PromHistory) {
    let wire = serde_json::to_string(h).expect("ser");
    assert!(!wire.contains(MARKER), "marker leaked into JSON: {wire}");
    let debug = format!("{h:?}");
    assert!(!debug.contains(MARKER), "marker leaked into Debug: {debug}");
}

fn unavailable_reason(h: &PromHistory) -> Option<PromUnavailableReason> {
    match &h.state {
        HistoryState::Unavailable { reason, hint } => {
            assert_eq!(hint, prom_hint(*reason), "hint must be the static one");
            assert!(!hint.is_empty(), "hint must be non-empty");
            assert!(!hint.contains(MARKER), "hint must never carry server text");
            Some(*reason)
        }
        HistoryState::Available => None,
    }
}

async fn call(port: u16, timeout: Duration) -> Result<PromHistory, K8xError> {
    call_with(port, &target(), &request(), timeout).await
}

async fn call_with(
    port: u16,
    t: &PromTarget,
    req: &HistoryRequest,
    timeout: Duration,
) -> Result<PromHistory, K8xError> {
    tokio::time::timeout(BOUND, fetch_history(&conn_for(port), t, req, timeout))
        .await
        .expect("bounded")
}

fn ipc_message(r: Result<PromHistory, K8xError>) -> String {
    match r {
        Err(K8xError::IpcValidation(m)) => m,
        other => panic!("expected IpcValidation, got {other:?}"),
    }
}

// ---------------------------------------------------------------------------
// Happy path: exactly one GET to the fixed proxy endpoint
// ---------------------------------------------------------------------------

#[tokio::test]
async fn fetch_history_sends_exactly_one_get_to_the_fixed_query_range_path() {
    let fake = fake_api(vec![(
        PROXY_PATH,
        json_reply("200 OK", &matrix_body(&happy_points())),
    )]);
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(h.state, HistoryState::Available);
    assert!(!h.truncated);
    assert_eq!(h.series.len(), 1);
    assert_eq!(h.series[0].container, "app");
    let vals: Vec<Option<f64>> = h.series[0].points.iter().map(|p| p.v).collect();
    assert_eq!(vals, vec![Some(0.25), Some(0.5), Some(1.0)]);
    assert_eq!(h.rate_window.as_deref(), Some("5m"));
    assert!(
        h.promql.contains("container_cpu_usage_seconds_total"),
        "{}",
        h.promql
    );
    assert!(h.promql.contains(r#"namespace="shop""#), "{}", h.promql);
    assert!(h.promql.contains(r#"pod="web-0""#), "{}", h.promql);
    // Range computed in Rust: 1 h window, 15 s step, end floored, never ahead.
    assert_eq!(h.end - h.start, 3600);
    assert_eq!(h.step_secs, 15);
    assert_eq!(h.end % 15, 0);
    assert!(h.end <= Timestamp::now().as_second() + 1);
    assert_no_marker(&h);

    // Exactly ONE request, GET, fixed path, exactly four encoded parameters
    // in order, and they carry the very range reported in the payload.
    let reqs = requests_of(&fake);
    assert_eq!(reqs.len(), 1, "{reqs:?}");
    let line = &reqs[0];
    let rest = line
        .strip_prefix(&format!("GET {PROXY_PATH}?"))
        .unwrap_or_else(|| panic!("unexpected request line: {line}"));
    let params: Vec<(&str, &str)> = rest
        .split('&')
        .map(|kv| kv.split_once('=').expect("key=value"))
        .collect();
    assert_eq!(
        params.iter().map(|(k, _)| *k).collect::<Vec<_>>(),
        ["query", "start", "end", "step"]
    );
    assert_eq!(params[1].1.parse::<i64>().expect("start"), h.start);
    assert_eq!(params[2].1.parse::<i64>().expect("end"), h.end);
    assert_eq!(params[3].1.parse::<u32>().expect("step"), h.step_secs);
    assert!(
        !line.contains(MARKER),
        "no server text may shape the request: {line}"
    );
}

#[tokio::test]
async fn fetch_history_empty_matrix_is_no_data_never_a_chart_of_zeros() {
    let body = json!({ "status": "success", "data": { "resultType": "matrix", "result": [] } });
    let fake = fake_api(vec![(PROXY_PATH, json_reply("200 OK", &body))]);
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(unavailable_reason(&h), Some(PromUnavailableReason::NoData));
    assert!(h.series.is_empty());
    assert_no_marker(&h);
    assert_eq!(requests_of(&fake).len(), 1);
}

// ---------------------------------------------------------------------------
// Failure classification: Ok(unavailable), static hints, no server text
// ---------------------------------------------------------------------------

#[tokio::test]
async fn fetch_history_http_errors_map_by_status_only() {
    for (status, code, want) in [
        ("401 Unauthorized", 401u16, PromUnavailableReason::Forbidden),
        ("403 Forbidden", 403, PromUnavailableReason::Forbidden),
        ("404 Not Found", 404, PromUnavailableReason::ServiceNotFound),
        ("503 Service Unavailable", 503, PromUnavailableReason::NoEndpoints),
        ("400 Bad Request", 400, PromUnavailableReason::QueryRejected),
        (
            "422 Unprocessable Entity",
            422,
            PromUnavailableReason::QueryRejected,
        ),
        ("500 Internal Server Error", 500, PromUnavailableReason::Error),
    ] {
        let fake = fake_api(vec![(PROXY_PATH, json_reply(status, &hostile_status_body(code)))]);
        let h = call(fake.port, CALL_TIMEOUT)
            .await
            .unwrap_or_else(|e| panic!("HTTP {code} must be Ok(unavailable), got {e:?}"));
        assert_eq!(unavailable_reason(&h), Some(want), "HTTP {code}");
        assert!(h.series.is_empty());
        assert_no_marker(&h);
        assert_eq!(requests_of(&fake).len(), 1, "HTTP {code}: exactly one request");
    }
}

/// C2: the hostile `Status` fields (`reason`, `details.*`) are carried by kube
/// but must never reach any output — classification uses the raw status only.
#[tokio::test]
async fn hostile_4xx_status_fields_never_surface() {
    let fake = fake_api(vec![(
        PROXY_PATH,
        json_reply("403 Forbidden", &hostile_status_body(403)),
    )]);
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(unavailable_reason(&h), Some(PromUnavailableReason::Forbidden));
    assert_no_marker(&h);

    // The same hostile Status classified directly: only the enum comes out.
    let status: kube::core::Status =
        serde_json::from_value(hostile_status_body(403)).expect("status fixture");
    let reason = classify_prom_error(&kube::Error::Api(Box::new(status)));
    assert_eq!(reason, PromUnavailableReason::Forbidden);
    assert!(!format!("{reason:?}").contains(MARKER));
    assert!(!prom_hint(reason).contains(MARKER));
}

#[tokio::test]
async fn fetch_history_stalled_error_body_is_classified_fast() {
    // 403 with a 64 MiB announced body that stalls after 256 KiB: the reader
    // must stop at the 64 KiB error cap and classify on the status at once.
    let fake = fake_api(vec![(PROXY_PATH, Reply::StalledForbidden)]);
    let start = Instant::now();
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(unavailable_reason(&h), Some(PromUnavailableReason::Forbidden));
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
    assert_no_marker(&h);
}

#[tokio::test]
async fn fetch_history_body_over_cap_is_too_large() {
    // One byte over the 2 MiB cap; the marker rides in the drained padding.
    let body = format!(
        r#"{{"status":"success","data":{{"resultType":"matrix","result":[]}},"pad":"{MARKER}{}"}}"#,
        "x".repeat(MAX_PROM_BODY_BYTES)
    );
    assert!(body.len() > MAX_PROM_BODY_BYTES);
    let fake = fake_api(vec![(
        PROXY_PATH,
        Reply::Respond {
            status: "200 OK",
            content_type: "application/json",
            body: body.into_bytes(),
        },
    )]);
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(unavailable_reason(&h), Some(PromUnavailableReason::TooLarge));
    assert_no_marker(&h);
    assert_eq!(requests_of(&fake).len(), 1);
}

#[tokio::test]
async fn fetch_history_garbage_body_is_invalid_response() {
    let fake = fake_api(vec![(
        PROXY_PATH,
        Reply::Respond {
            status: "200 OK",
            content_type: "application/json",
            body: format!("not json {MARKER}").into_bytes(),
        },
    )]);
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(
        unavailable_reason(&h),
        Some(PromUnavailableReason::InvalidResponse)
    );
    assert_no_marker(&h);
}

#[tokio::test]
async fn fetch_history_prometheus_error_document_is_invalid_response() {
    // `status:error` — `error`/`errorType`/`warnings` are drained, never read.
    let body = json!({
        "status": "error", "errorType": "bad_data", "error": MARKER, "warnings": [MARKER]
    });
    let fake = fake_api(vec![(PROXY_PATH, json_reply("200 OK", &body))]);
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(
        unavailable_reason(&h),
        Some(PromUnavailableReason::InvalidResponse)
    );
    assert_no_marker(&h);
}

#[tokio::test]
async fn fetch_history_timeout_is_unavailable() {
    let fake = fake_api(vec![(PROXY_PATH, Reply::Hang)]);
    let start = Instant::now();
    let h = call(fake.port, SHORT).await.expect("timeout is not Err");
    assert_eq!(unavailable_reason(&h), Some(PromUnavailableReason::Timeout));
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
    assert_no_marker(&h);
}

// ---------------------------------------------------------------------------
// Invalid arguments: Err(IpcValidation) with ZERO requests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn invalid_selector_sends_zero_requests() {
    let cases: Vec<(HistorySelector, &str)> = vec![
        (
            HistorySelector {
                namespace: "Shop".to_owned(),
                pods: vec!["web-0".to_owned()],
            },
            "namespace",
        ),
        (
            HistorySelector {
                namespace: "shop".to_owned(),
                pods: vec![],
            },
            "pods",
        ),
        (
            HistorySelector {
                namespace: "shop".to_owned(),
                pods: vec![format!("{MARKER}\"")],
            },
            "pod",
        ),
    ];
    for (selector, field) in cases {
        let fake = fake_api(vec![(
            PROXY_PATH,
            json_reply("200 OK", &matrix_body(&happy_points())),
        )]);
        let req = HistoryRequest {
            selector,
            ..request()
        };
        let msg = ipc_message(call_with(fake.port, &target(), &req, CALL_TIMEOUT).await);
        assert!(msg.contains(field), "message must name {field}: {msg}");
        assert!(!msg.contains(MARKER), "input must not be echoed: {msg}");
        assert!(requests_of(&fake).is_empty(), "0 requests on invalid input");
    }
}

/// C1: every pub entry point re-validates the target STRUCT (not just the
/// string it came from) before any path is built — `/`, `..`, extra `:` and
/// a non-canonical leading-zero port (C6) are rejected with 0 requests.
#[tokio::test]
async fn hostile_target_fields_send_zero_requests() {
    let hostile = [
        PromTarget {
            namespace: "a/b".to_owned(),
            service: "prometheus-operated".to_owned(),
            port: "9090".to_owned(),
        },
        PromTarget {
            namespace: "..".to_owned(),
            service: "prometheus-operated".to_owned(),
            port: "9090".to_owned(),
        },
        PromTarget {
            namespace: "monitoring".to_owned(),
            service: "../evil".to_owned(),
            port: "9090".to_owned(),
        },
        PromTarget {
            namespace: "monitoring".to_owned(),
            service: "prometheus-operated".to_owned(),
            port: "90:90".to_owned(),
        },
        PromTarget {
            namespace: "monitoring".to_owned(),
            service: "prometheus-operated".to_owned(),
            port: "9090/../../-/quit".to_owned(),
        },
        PromTarget {
            namespace: "monitoring".to_owned(),
            service: "prometheus-operated".to_owned(),
            port: "09090".to_owned(),
        },
        PromTarget {
            namespace: "monitoring".to_owned(),
            service: MARKER.to_owned(),
            port: "9090".to_owned(),
        },
    ];
    for t in hostile {
        let fake = fake_api(vec![(
            PROXY_PATH,
            json_reply("200 OK", &matrix_body(&happy_points())),
        )]);
        let err = call_with(fake.port, &t, &request(), CALL_TIMEOUT)
            .await
            .expect_err("hostile target fields must be Err");
        let msg = ipc_message(Err(err));
        assert!(msg.contains("target"), "message must name target: {msg}");
        assert!(!msg.contains(MARKER), "input must not be echoed: {msg}");
        assert!(requests_of(&fake).is_empty(), "0 requests for {t:?}");
    }
}

// ---------------------------------------------------------------------------
// C3: duplicate / out-of-order timestamps are dropped
// ---------------------------------------------------------------------------

#[test]
fn parse_query_range_drops_duplicate_and_out_of_order_timestamps() {
    let range = RangeParams {
        start_secs: 1000,
        end_secs: 2000,
        step_secs: 15,
    };
    let body = matrix_body(&[
        (json!(1000), "1"),
        (json!(1015), "2"),
        (json!(1015), "3"), // duplicate second
        (json!(1005), "4"), // out of order
        (json!(1030), "5"),
        (json!(1015.5), "6"), // floors onto the duplicate second
        (json!(1045), "7"),
    ]);
    let d = parse_query_range(&body.to_string().into_bytes(), &range).expect("ok");
    let kept: Vec<(i64, Option<f64>)> = d.series[0].points.iter().map(|p| (p.t, p.v)).collect();
    assert_eq!(
        kept,
        vec![
            (1000, Some(1.0)),
            (1015, Some(2.0)),
            (1030, Some(5.0)),
            (1045, Some(7.0))
        ],
        "only strictly increasing timestamps survive, first value wins"
    );
}

#[tokio::test]
async fn fetch_history_drops_duplicate_and_out_of_order_points() {
    let now = Timestamp::now().as_second();
    let points = vec![
        (json!(now - 60), "0.25"),
        (json!(now - 45), "0.5"),
        (json!(now - 45), "9"), // duplicate second
        (json!(now - 50), "9"), // out of order
        (json!(now - 30), "1"),
    ];
    let fake = fake_api(vec![(PROXY_PATH, json_reply("200 OK", &matrix_body(&points)))]);
    let h = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(h.state, HistoryState::Available);
    let kept: Vec<(i64, Option<f64>)> = h.series[0].points.iter().map(|p| (p.t, p.v)).collect();
    assert_eq!(
        kept,
        vec![
            (now - 60, Some(0.25)),
            (now - 45, Some(0.5)),
            (now - 30, Some(1.0))
        ],
        "duplicates / out-of-order points never reach the chart"
    );
    assert_no_marker(&h);
}
