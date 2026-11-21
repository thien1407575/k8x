//! CS-32 32-2 tests — `parse_service_candidates` (pure typed decode) and
//! `discover_prometheus` against a loopback fake API server
//! (openspec/changes/cs-32-metrics/tasks.md 32-2, implementer-written).
//!
//! Covers: ≤ 3 selector GETs of `limit=50`, `ExternalName` dropped, names and
//! ports revalidated, preferred-port rule, ≤ 20 deduped candidates, a Service
//! list failure (403/404/garbage/over-cap/timeout) is `Ok(Unavailable)` with
//! the static hint and never `Err`, and a hostile marker never surfaces in
//! JSON/Debug/hints. `k8x-kube` has no `tracing` dependency, so the marker is
//! asserted absent from every output surface instead of a log capture.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use k8x_kube::client::ClusterConnection;
use k8x_kube::prometheus::{
    PromDiscovery, PromDiscoveryState, PromUnavailableReason, discover_prometheus, parse_service_candidates,
    parse_target, prom_hint,
};
use serde_json::{Value, json};

const MARKER: &str = "CS32-DISCOVERY-MARKER";
const BOUND: Duration = Duration::from_secs(20);
const CALL_TIMEOUT: Duration = Duration::from_secs(6);
const SHORT: Duration = Duration::from_millis(500);
/// Substrings of the percent-encoded selectors in the request line.
const SEL_NAME: &str = "app.kubernetes.io%2Fname%3Dprometheus";
const SEL_OPERATED: &str = "operated-prometheus%3Dtrue";
const SEL_APP: &str = "app%3Dprometheus";

// ---------------------------------------------------------------------------
// Pure decode
// ---------------------------------------------------------------------------

fn svc(ns: &str, name: &str, ty: &str, ports: &[(&str, i64)]) -> Value {
    let ports: Vec<Value> = ports
        .iter()
        .map(|(n, p)| {
            if n.is_empty() {
                json!({ "port": p, "protocol": "TCP" })
            } else {
                json!({ "name": n, "port": p, "protocol": "TCP" })
            }
        })
        .collect();
    json!({
        "metadata": { "namespace": ns, "name": name, "annotations": { "x": MARKER } },
        "spec": { "type": ty, "ports": ports, "clusterIP": "10.0.0.1" },
        "status": { "loadBalancer": {} }
    })
}

fn list(items: Vec<Value>) -> Vec<u8> {
    json!({ "kind": "ServiceList", "apiVersion": "v1", "metadata": { "resourceVersion": "1" }, "items": items })
        .to_string()
        .into_bytes()
}

fn specs(body: &[u8]) -> Vec<String> {
    let (c, _) = parse_service_candidates(body).expect("decode");
    c.iter().map(|c| c.target.to_spec()).collect()
}

#[test]
fn decode_picks_the_preferred_port() {
    let body = list(vec![
        svc(
            "monitoring",
            "web-first",
            "ClusterIP",
            &[("metrics", 8080), ("web", 9091)],
        ),
        svc(
            "monitoring",
            "named-http",
            "ClusterIP",
            &[("metrics", 8080), ("http", 9092)],
        ),
        svc(
            "monitoring",
            "nine-oh-nine-oh",
            "ClusterIP",
            &[("a", 1234), ("b", 9090)],
        ),
        svc(
            "monitoring",
            "first-port",
            "ClusterIP",
            &[("a", 1234), ("b", 5678)],
        ),
        svc("monitoring", "unnamed", "ClusterIP", &[("", 7000)]),
    ]);
    assert_eq!(
        specs(&body),
        vec![
            "monitoring/web-first:9091",
            "monitoring/named-http:9092",
            "monitoring/nine-oh-nine-oh:9090",
            "monitoring/first-port:1234",
            "monitoring/unnamed:7000",
        ]
    );
}

#[test]
fn decode_drops_external_name_and_portless_services() {
    let body = list(vec![
        svc("monitoring", "ext", "ExternalName", &[("web", 9090)]),
        svc("monitoring", "headless", "ClusterIP", &[]),
        svc("monitoring", "ok", "NodePort", &[("web", 9090)]),
        svc("monitoring", "lb", "LoadBalancer", &[("web", 9090)]),
    ]);
    assert_eq!(specs(&body), vec!["monitoring/ok:9090", "monitoring/lb:9090"]);
}

#[test]
fn decode_revalidates_names_and_ports() {
    let body = list(vec![
        svc("Monitoring", "p", "ClusterIP", &[("web", 9090)]),
        svc("monitoring", "9starts-with-digit", "ClusterIP", &[("web", 9090)]),
        svc("monitoring", "has.dot", "ClusterIP", &[("web", 9090)]),
        svc("a/b", "p", "ClusterIP", &[("web", 9090)]),
        svc("monitoring", "port-zero", "ClusterIP", &[("web", 0)]),
        svc("monitoring", "port-big", "ClusterIP", &[("web", 65536)]),
        svc("monitoring", "port-neg", "ClusterIP", &[("web", -1)]),
        svc(
            "monitoring",
            "second-port-ok",
            "ClusterIP",
            &[("web", 0), ("x", 8080)],
        ),
        svc("monitoring", "good", "ClusterIP", &[("web", 9090)]),
    ]);
    assert_eq!(
        specs(&body),
        vec!["monitoring/second-port-ok:8080", "monitoring/good:9090"]
    );
}

#[test]
fn decode_reads_at_most_eight_ports_per_service() {
    let mut ports: Vec<(&str, i64)> = (1..=8).map(|i| ("p", 1000 + i)).collect();
    ports.push(("web", 9999)); // 9th: beyond the cap, must not be chosen
    let body = list(vec![svc("monitoring", "wide", "ClusterIP", &ports)]);
    assert_eq!(specs(&body), vec!["monitoring/wide:1001"]);
}

#[test]
fn decode_flags_a_continued_list_as_truncated() {
    let body = json!({ "metadata": { "continue": "abc" }, "items": [] })
        .to_string()
        .into_bytes();
    assert_eq!(parse_service_candidates(&body).expect("decode"), (vec![], true));
    let body = json!({ "metadata": { "continue": "" }, "items": [] })
        .to_string()
        .into_bytes();
    assert_eq!(parse_service_candidates(&body).expect("decode"), (vec![], false));
}

#[test]
fn decode_rejects_garbage_and_never_retains_server_text() {
    for body in [
        &b"not json"[..],
        b"[]",
        b"{\"items\": 7}",
        b"{\"items\": [1]}",
        b"",
    ] {
        assert_eq!(
            parse_service_candidates(body),
            Err(PromUnavailableReason::InvalidResponse)
        );
    }
    let body = list(vec![svc("monitoring", "ok", "ClusterIP", &[("web", 9090)])]);
    let decoded = parse_service_candidates(&body).expect("decode");
    assert!(!format!("{decoded:?}").contains(MARKER));
}

#[test]
fn decode_survives_hostile_nesting() {
    let deep = format!("{}1{}", "[".repeat(5000), "]".repeat(5000));
    let body = format!("{{\"items\":[{{\"metadata\":{{\"name\":\"a\"}},\"spec\":{{\"x\":{deep}}}}}]}}");
    // Ok or a decode error; never a panic / stack overflow.
    let _ = parse_service_candidates(body.as_bytes());
}

// ---------------------------------------------------------------------------
// Loopback fake API server (request log, routing on the request-line substring)
// ---------------------------------------------------------------------------

#[derive(Clone)]
enum Reply {
    Respond { status: &'static str, body: Vec<u8> },
    Hang,
}

fn ok(body: Vec<u8>) -> Reply {
    Reply::Respond {
        status: "200 OK",
        body,
    }
}

struct Fake {
    port: u16,
    requests: Arc<Mutex<Vec<String>>>,
}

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
    let reply = routes
        .iter()
        .find(|(sub, _)| target.contains(sub))
        .map(|(_, r)| r.clone())
        .unwrap_or(Reply::Respond {
            status: "404 Not Found",
            body: b"404 page not found".to_vec(),
        });
    match reply {
        Reply::Hang => std::thread::sleep(Duration::from_secs(30)),
        Reply::Respond { status, body } => {
            let head = format!(
                "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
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
    let mut config = kube::Config::new(uri);
    config.default_retry = false;
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "prom-discovery-test")
}

fn requests_of(fake: &Fake) -> Vec<String> {
    fake.requests.lock().expect("lock").clone()
}

async fn call(fake: &Fake, timeout: Duration) -> PromDiscovery {
    tokio::time::timeout(BOUND, discover_prometheus(&conn_for(fake.port), timeout))
        .await
        .expect("bounded")
        .expect("a server failure is never an Err")
}

fn assert_no_marker(d: &PromDiscovery) {
    let wire = serde_json::to_string(d).expect("ser");
    assert!(!wire.contains(MARKER), "marker leaked into JSON: {wire}");
    assert!(!format!("{d:?}").contains(MARKER), "marker leaked into Debug");
}

fn specs_of(d: &PromDiscovery) -> Vec<String> {
    d.candidates.iter().map(|c| c.target.to_spec()).collect()
}

fn failure(d: &PromDiscovery) -> PromUnavailableReason {
    match &d.state {
        PromDiscoveryState::Unavailable { reason, hint } => {
            assert_eq!(hint, prom_hint(*reason), "hint must be the static one");
            assert!(d.candidates.is_empty());
            *reason
        }
        PromDiscoveryState::Available => panic!("expected unavailable, got {d:?}"),
    }
}

// ---------------------------------------------------------------------------
// Loopback tests
// ---------------------------------------------------------------------------

#[tokio::test]
async fn sends_three_selector_gets_with_limit_50_and_dedupes() {
    let one = list(vec![svc(
        "monitoring",
        "prometheus-operated",
        "ClusterIP",
        &[("web", 9090)],
    )]);
    let two = list(vec![
        svc("monitoring", "prometheus-operated", "ClusterIP", &[("web", 9090)]),
        svc("monitoring", "prometheus-k8s", "ClusterIP", &[("web", 9090)]),
    ]);
    let fake = fake_api(vec![
        (SEL_NAME, ok(one)),
        (SEL_OPERATED, ok(two)),
        (SEL_APP, ok(list(vec![]))),
    ]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(d.state, PromDiscoveryState::Available);
    assert!(!d.truncated);
    assert_eq!(
        specs_of(&d),
        vec![
            "monitoring/prometheus-operated:9090",
            "monitoring/prometheus-k8s:9090"
        ]
    );
    let reqs = requests_of(&fake);
    assert_eq!(reqs.len(), 3, "{reqs:?}");
    for (req, sel) in reqs.iter().zip([SEL_NAME, SEL_OPERATED, SEL_APP]) {
        assert!(req.starts_with("GET /api/v1/services?labelSelector="), "{req}");
        assert!(req.contains(sel), "{req}");
        assert!(req.ends_with("&limit=50"), "{req}");
    }
    assert_no_marker(&d);
}

#[tokio::test]
async fn no_candidates_is_available_and_empty() {
    let fake = fake_api(vec![
        (SEL_NAME, ok(list(vec![]))),
        (SEL_OPERATED, ok(list(vec![]))),
        (SEL_APP, ok(list(vec![]))),
    ]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(d.state, PromDiscoveryState::Available);
    assert!(d.candidates.is_empty() && !d.truncated);
}

#[tokio::test]
async fn candidates_are_capped_at_twenty() {
    let items: Vec<Value> = (0..30)
        .map(|i| svc("monitoring", &format!("prom-{i}"), "ClusterIP", &[("web", 9090)]))
        .collect();
    let fake = fake_api(vec![
        (SEL_NAME, ok(list(items))),
        (SEL_OPERATED, ok(list(vec![]))),
        (SEL_APP, ok(list(vec![]))),
    ]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(d.candidates.len(), 20);
    assert!(d.truncated);
    assert_eq!(specs_of(&d)[0], "monitoring/prom-0:9090");
}

#[tokio::test]
async fn external_name_and_hostile_services_never_become_candidates() {
    let items = vec![
        svc("monitoring", "ext", "ExternalName", &[("web", 9090)]),
        svc("monitoring", "bad/name", "ClusterIP", &[("web", 9090)]),
        svc("monitoring", "good", "ClusterIP", &[("web", 9090)]),
    ];
    let fake = fake_api(vec![
        (SEL_NAME, ok(list(items))),
        (SEL_OPERATED, ok(list(vec![]))),
        (SEL_APP, ok(list(vec![]))),
    ]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(specs_of(&d), vec!["monitoring/good:9090"]);
    assert!(
        d.candidates
            .iter()
            .all(|c| parse_target(&c.target.to_spec()).ok().as_ref() == Some(&c.target))
    );
    assert_no_marker(&d);
}

#[tokio::test]
async fn forbidden_is_unavailable_not_err_and_stops_at_the_first_failure() {
    let body = json!({ "kind": "Status", "status": "Failure", "code": 403, "reason": MARKER,
                       "message": MARKER, "details": { "kind": MARKER, "group": MARKER } })
    .to_string()
    .into_bytes();
    let fake = fake_api(vec![(
        "/api/v1/services",
        Reply::Respond {
            status: "403 Forbidden",
            body,
        },
    )]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(failure(&d), PromUnavailableReason::Forbidden);
    assert_eq!(requests_of(&fake).len(), 1);
    assert_no_marker(&d);
}

#[tokio::test]
async fn a_later_selector_failure_discards_nothing_silently() {
    // The first selector succeeds, the second is forbidden: the whole result
    // is `Unavailable` (one honest reason), not a half-list.
    let one = list(vec![svc("monitoring", "p", "ClusterIP", &[("web", 9090)])]);
    let fake = fake_api(vec![
        (SEL_NAME, ok(one)),
        (
            SEL_OPERATED,
            Reply::Respond {
                status: "403 Forbidden",
                body: b"{}".to_vec(),
            },
        ),
    ]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(failure(&d), PromUnavailableReason::Forbidden);
}

#[tokio::test]
async fn garbage_and_oversized_bodies_are_unavailable_with_static_hints() {
    let garbage = ok(format!("{MARKER} <html>").into_bytes());
    let fake = fake_api(vec![("/api/v1/services", garbage)]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(failure(&d), PromUnavailableReason::InvalidResponse);
    assert_no_marker(&d);

    // > 512 KiB frame cap.
    let big = ok(format!("{{\"items\":[],\"pad\":\"{}\"}}", "x".repeat(600 * 1024)).into_bytes());
    let fake = fake_api(vec![("/api/v1/services", big)]);
    let d = call(&fake, CALL_TIMEOUT).await;
    assert_eq!(failure(&d), PromUnavailableReason::TooLarge);
}

#[tokio::test]
async fn a_hanging_server_is_a_timeout_state() {
    let fake = fake_api(vec![("/api/v1/services", Reply::Hang)]);
    let d = call(&fake, SHORT).await;
    assert_eq!(failure(&d), PromUnavailableReason::Timeout);
}
