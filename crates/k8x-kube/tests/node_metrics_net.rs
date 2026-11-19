//! CS-29a network tests — `node_usage_list` against a loopback fake API
//! server (openspec/changes/cs-29-metrics/tasks.md 29-1, written by the
//! implementer; the pure acceptance tests live in `tests/node_metrics.rs`).
//!
//! Covers: concurrent GETs (node list capped at `MAX_NODE_METRICS_ITEMS`,
//! metrics body capped at `MAX_NODE_METRICS_BYTES`), 403/404/503/garbage/
//! over-cap/timeout metrics failures → `Ok` with unavailable rows still
//! listed, a failing/timed-out Node list → `Err`, and the hostile-body
//! marker never surfacing in any output (JSON, Debug, hints, errors).
//!
//! Tracing capture: `k8x-kube` has no `tracing` dependency and this change
//! adds none (design.md: new dependencies NONE), so no subscriber can be
//! installed here. The metrics path (`node_metrics`, `fetch_capped`,
//! `decode_capped`) contains no log statements at all; the marker is
//! asserted absent from every output surface instead.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8s_openapi::jiff::Timestamp;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::metrics::{MetricsListState, MetricsSample, ResourceAmounts, UnavailableReason, UsageSource};
use k8x_kube::node_metrics::{
    MAX_NODE_METRICS_BYTES, MAX_NODE_METRICS_ITEMS, NODE_METRICS_PATH, NodeUsageList, node_usage_list,
};
use serde_json::{Value, json};

const NODES_PATH: &str = "/api/v1/nodes";
/// Marker carried by hostile bodies; must never surface in any output.
const MARKER: &str = "CS29-NODE-METRICS-MARKER";
/// Outer bound so a regression can never hang the suite.
const BOUND: Duration = Duration::from_secs(20);
/// Caller budget of the happy-path / failure-classification tests.
const CALL_TIMEOUT: Duration = Duration::from_secs(6);
/// Short budget for the timeout tests.
const SHORT: Duration = Duration::from_millis(500);
/// A capped/timeout answer must arrive well before this.
const FAST: Duration = Duration::from_secs(3);
const GI: u64 = 1024 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Fake API server (path routing, request log) — same shape as pod_metrics.rs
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
    /// body stalls — a capped reader must classify on the HTTP status fast.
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

/// Routes on the exact path (query ignored); unknown paths → plain-text 404
/// (what an apiserver answers for an API group it does not serve).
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
    ClusterConnection::from_client(client, "node-metrics-test")
}

fn requests_of(fake: &Fake) -> Vec<String> {
    fake.requests.lock().expect("lock").clone()
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn node_list_json(names: &[&str]) -> Value {
    let items: Vec<Value> = names
        .iter()
        .map(|n| {
            json!({
                "metadata": { "name": n },
                "status": { "allocatable": { "cpu": "2", "memory": "4Gi" } }
            })
        })
        .collect();
    json!({
        "apiVersion": "v1", "kind": "NodeList",
        "metadata": { "resourceVersion": "1" },
        "items": items
    })
}

/// Sample time relative to the real clock (`node_usage_list` uses `now()`).
fn fresh_ts() -> String {
    Timestamp::from_second(Timestamp::now().as_second() - 10)
        .expect("ts")
        .to_string()
}

fn metrics_ok_body() -> Value {
    json!({
        "kind": "NodeMetricsList", "apiVersion": "metrics.k8s.io/v1beta1",
        "items": [
            { "metadata": { "name": "n1" }, "timestamp": fresh_ts(), "window": "20s",
              "usage": { "cpu": "500m", "memory": "1Gi" } }
        ]
    })
}

fn status_body(code: u16) -> Value {
    json!({
        "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "message": format!("{MARKER} must never surface"), "code": code
    })
}

fn nodes_ok(names: &[&str]) -> (&'static str, Reply) {
    (NODES_PATH, json_reply("200 OK", &node_list_json(names)))
}

/// The marker must not appear in ANY output surface of the payload.
fn assert_no_marker(list: &NodeUsageList) {
    let wire = serde_json::to_string(list).expect("ser");
    assert!(!wire.contains(MARKER), "marker leaked into JSON: {wire}");
    let debug = format!("{list:?}");
    assert!(!debug.contains(MARKER), "marker leaked into Debug: {debug}");
}

fn list_reason(list: &NodeUsageList) -> Option<UnavailableReason> {
    match &list.state {
        MetricsListState::Unavailable { reason, hint } => {
            assert!(!hint.is_empty(), "hint must be static and non-empty");
            Some(*reason)
        }
        MetricsListState::Available => None,
    }
}

fn sample_reason(sample: &MetricsSample) -> Option<UnavailableReason> {
    match sample {
        MetricsSample::Unavailable { reason, hint } => {
            assert!(!hint.is_empty(), "hint must be static and non-empty");
            Some(*reason)
        }
        MetricsSample::Available { .. } => None,
    }
}

async fn call(port: u16, timeout: Duration) -> Result<NodeUsageList, K8xError> {
    tokio::time::timeout(BOUND, node_usage_list(&conn_for(port), timeout))
        .await
        .expect("bounded")
}

// ---------------------------------------------------------------------------
// Happy path
// ---------------------------------------------------------------------------

#[tokio::test]
async fn node_usage_list_joins_nodes_and_metrics_over_http() {
    let fake = fake_api(vec![
        nodes_ok(&["n2", "n1"]),
        (NODE_METRICS_PATH, json_reply("200 OK", &metrics_ok_body())),
    ]);
    let out = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(out.source, UsageSource::MetricsServer);
    assert_eq!(out.state, MetricsListState::Available);
    assert!(!out.truncated);
    let names: Vec<&str> = out.items.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["n1", "n2"], "sorted by name, one row per node");

    let n1 = &out.items[0];
    assert_eq!(
        n1.usage,
        ResourceAmounts {
            cpu_millis: Some(500),
            memory_bytes: Some(GI)
        }
    );
    assert_eq!(n1.allocatable.cpu_millis, Some(2000));
    assert_eq!(n1.allocatable.memory_bytes, Some(4 * GI));
    assert_eq!(n1.pct_of_allocatable.cpu, Some(25));
    assert_eq!(n1.pct_of_allocatable.memory, Some(25));
    assert!(
        matches!(&n1.sample, MetricsSample::Available { window_secs: Some(20), age_secs, .. } if *age_secs <= 15),
        "{:?}",
        n1.sample
    );

    // n2 has no sample: listed, usage unknown (never 0), allocatable kept.
    let n2 = &out.items[1];
    assert_eq!(n2.usage, ResourceAmounts::default());
    assert_eq!(n2.allocatable.cpu_millis, Some(2000));
    assert_eq!(sample_reason(&n2.sample), Some(UnavailableReason::NoSample));
    assert_no_marker(&out);

    // Read-only GETs; the node list is capped, the metrics GET hits the
    // frozen collection path.
    let reqs = requests_of(&fake);
    assert_eq!(reqs.len(), 2, "{reqs:?}");
    assert!(
        reqs.iter().any(|r| r.starts_with(&format!("GET {NODES_PATH}?"))
            && r.contains(&format!("limit={MAX_NODE_METRICS_ITEMS}"))),
        "node list must be capped: {reqs:?}"
    );
    assert!(
        reqs.iter().any(|r| {
            // kube serializes empty list params as a bare `?` — the path
            // must be exact and the query must carry no parameters.
            let mut parts = r.splitn(2, '?');
            parts.next() == Some(format!("GET {NODE_METRICS_PATH}").as_str())
                && parts.next().unwrap_or("").trim_matches('&').is_empty()
        }),
        "metrics collection path: {reqs:?}"
    );
}

// ---------------------------------------------------------------------------
// Metrics failures → Ok, rows still listed, usage None
// ---------------------------------------------------------------------------

#[tokio::test]
async fn metrics_403_keeps_node_rows_without_usage() {
    let fake = fake_api(vec![
        nodes_ok(&["n1"]),
        (NODE_METRICS_PATH, json_reply("403 Forbidden", &status_body(403))),
    ]);
    let out = call(fake.port, CALL_TIMEOUT)
        .await
        .expect("metrics failure is not Err");
    assert_eq!(list_reason(&out), Some(UnavailableReason::Forbidden));
    assert_eq!(out.items.len(), 1);
    let row = &out.items[0];
    assert_eq!(row.name, "n1");
    assert_eq!(row.usage, ResourceAmounts::default());
    assert_eq!(row.pct_of_allocatable.cpu, None);
    assert_eq!(row.allocatable.cpu_millis, Some(2000), "spec data stays");
    assert_eq!(sample_reason(&row.sample), Some(UnavailableReason::Forbidden));
    assert_no_marker(&out);
}

#[tokio::test]
async fn metrics_bare_404_is_api_unavailable() {
    // Plain-text 404 with a hostile body: the API group is not served.
    let fake = fake_api(vec![
        nodes_ok(&["n1"]),
        (
            NODE_METRICS_PATH,
            Reply::Respond {
                status: "404 Not Found",
                content_type: "text/plain",
                body: format!("{MARKER} 404 page not found").into_bytes(),
            },
        ),
    ]);
    let out = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(list_reason(&out), Some(UnavailableReason::MetricsApiUnavailable));
    assert_eq!(out.items.len(), 1);
    assert_eq!(out.items[0].usage, ResourceAmounts::default());
    assert_eq!(
        sample_reason(&out.items[0].sample),
        Some(UnavailableReason::MetricsApiUnavailable)
    );
    assert_no_marker(&out);
}

#[tokio::test]
async fn metrics_503_is_api_unavailable() {
    let fake = fake_api(vec![
        nodes_ok(&["n1"]),
        (
            NODE_METRICS_PATH,
            json_reply("503 Service Unavailable", &status_body(503)),
        ),
    ]);
    let out = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(list_reason(&out), Some(UnavailableReason::MetricsApiUnavailable));
    assert_eq!(out.items.len(), 1);
    assert_eq!(out.items[0].usage, ResourceAmounts::default());
    assert_no_marker(&out);
}

#[tokio::test]
async fn metrics_body_over_cap_is_too_large() {
    // One byte over the 4 MiB cap (unknown keys are drained, never decoded).
    let body = format!(r#"{{"items":[],"pad":"{}"}}"#, "x".repeat(MAX_NODE_METRICS_BYTES));
    assert!(body.len() > MAX_NODE_METRICS_BYTES);
    let fake = fake_api(vec![
        nodes_ok(&["n1"]),
        (
            NODE_METRICS_PATH,
            Reply::Respond {
                status: "200 OK",
                content_type: "application/json",
                body: body.into_bytes(),
            },
        ),
    ]);
    let out = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(list_reason(&out), Some(UnavailableReason::TooLarge));
    assert_eq!(out.items.len(), 1);
    assert_eq!(out.items[0].usage, ResourceAmounts::default());
    assert_no_marker(&out);
}

#[tokio::test]
async fn metrics_stalled_error_body_is_classified_fast() {
    let fake = fake_api(vec![
        nodes_ok(&["n1"]),
        (NODE_METRICS_PATH, Reply::StalledForbidden),
    ]);
    let start = Instant::now();
    let out = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(list_reason(&out), Some(UnavailableReason::Forbidden));
    assert_eq!(out.items.len(), 1);
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
    assert_no_marker(&out);
}

#[tokio::test]
async fn metrics_garbage_body_is_invalid_response() {
    let fake = fake_api(vec![
        nodes_ok(&["n1"]),
        (
            NODE_METRICS_PATH,
            Reply::Respond {
                status: "200 OK",
                content_type: "application/json",
                body: format!("not json {MARKER}").into_bytes(),
            },
        ),
    ]);
    let out = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(list_reason(&out), Some(UnavailableReason::InvalidResponse));
    assert_eq!(out.items.len(), 1);
    assert_eq!(out.items[0].usage, ResourceAmounts::default());
    assert_no_marker(&out);
}

#[tokio::test]
async fn metrics_timeout_keeps_node_rows() {
    let fake = fake_api(vec![nodes_ok(&["n1"]), (NODE_METRICS_PATH, Reply::Hang)]);
    let start = Instant::now();
    let out = call(fake.port, SHORT).await.expect("ok");
    assert_eq!(list_reason(&out), Some(UnavailableReason::Timeout));
    assert_eq!(out.items.len(), 1);
    assert_eq!(out.items[0].usage, ResourceAmounts::default());
    assert_eq!(
        sample_reason(&out.items[0].sample),
        Some(UnavailableReason::Timeout)
    );
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
    assert_no_marker(&out);
}

// ---------------------------------------------------------------------------
// Node list failures → Err
// ---------------------------------------------------------------------------

#[tokio::test]
async fn node_list_failure_is_err() {
    let fake = fake_api(vec![
        (
            NODES_PATH,
            json_reply("500 Internal Server Error", &status_body(500)),
        ),
        (NODE_METRICS_PATH, json_reply("200 OK", &metrics_ok_body())),
    ]);
    let err = call(fake.port, CALL_TIMEOUT)
        .await
        .expect_err("node list failure is Err");
    match &err {
        K8xError::K8s { code, reason, .. } => {
            assert_eq!(*code, K8sErrorCode::ServerError);
            assert_eq!(reason, "http 500");
        }
        other => panic!("expected K8s error, got {other:?}"),
    }
    assert!(!format!("{err:?}").contains(MARKER), "{err:?}");
}

#[tokio::test]
async fn node_list_timeout_is_err() {
    let fake = fake_api(vec![
        (NODES_PATH, Reply::Hang),
        (NODE_METRICS_PATH, json_reply("200 OK", &metrics_ok_body())),
    ]);
    let start = Instant::now();
    let err = call(fake.port, SHORT).await.expect_err("timeout is Err");
    match &err {
        K8xError::K8s { code, reason, .. } => {
            assert_eq!(*code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout");
        }
        other => panic!("expected K8s timeout error, got {other:?}"),
    }
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
    assert!(!format!("{err:?}").contains(MARKER), "{err:?}");
}

// ---------------------------------------------------------------------------
// Hostile content never reaches the output
// ---------------------------------------------------------------------------

#[tokio::test]
async fn hostile_body_and_names_never_surface() {
    // Metrics body: marker in unknown keys (top level, metadata, nested),
    // an item named after the marker and one with a control character —
    // both invalid DNS-1123 subdomains, dropped. Node list: one valid node
    // plus invalid names carrying the marker / a control character.
    let metrics = json!({
        "kind": "NodeMetricsList",
        "evil": MARKER,
        "items": [
            { "metadata": { "name": "n1", "labels": { "evil": MARKER } },
              "timestamp": fresh_ts(), "window": "20s",
              "usage": { "cpu": "100m", "memory": "1Mi" },
              "evil": { "deep": [MARKER, { "x": MARKER }] } },
            { "metadata": { "name": MARKER }, "usage": { "cpu": "1" } },
            { "metadata": { "name": "bad\u{0007}name" }, "usage": { "cpu": "1" } }
        ]
    });
    let nodes = json!({
        "apiVersion": "v1", "kind": "NodeList", "metadata": { "resourceVersion": "1" },
        "items": [
            { "metadata": { "name": "n1" }, "status": { "allocatable": { "cpu": "2", "memory": "4Gi" } } },
            { "metadata": { "name": format!("bad-{MARKER}") }, "status": { "allocatable": { "cpu": "2" } } },
            { "metadata": { "name": "bad\u{0007}node" }, "status": { "allocatable": { "cpu": "2" } } }
        ]
    });
    let fake = fake_api(vec![
        (NODES_PATH, json_reply("200 OK", &nodes)),
        (NODE_METRICS_PATH, json_reply("200 OK", &metrics)),
    ]);
    let out = call(fake.port, CALL_TIMEOUT).await.expect("ok");
    assert_eq!(out.state, MetricsListState::Available);
    let names: Vec<&str> = out.items.iter().map(|r| r.name.as_str()).collect();
    assert_eq!(names, ["n1"], "invalid node names never reach the rows");
    assert_eq!(out.items[0].usage.cpu_millis, Some(100));
    assert_no_marker(&out);
}
