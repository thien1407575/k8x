//! CS-33 slice 33-1 network tests — `topology_for` against a loopback fake API
//! server (openspec/changes/cs-33-helm-topology/tasks.md 33-1, written by the
//! implementer; the pure acceptance tests live in `tests/topology.rs`).
//!
//! Covers: one capped list GET per kind (`limit=500`, namespaced paths only),
//! a failing kind (403 / timeout / over-cap body / `continue` token) becomes an
//! entry of `unavailable` while the graph is still built from the rest, a
//! failing root kind is an error, the namespace is validated before any
//! request (design-review A9), and a hostile-body marker never surfaces in any
//! output surface (JSON, Debug).

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8x_core::K8xError;
use k8x_kube::client::ClusterConnection;
use k8x_kube::topology::{
    MAX_TOPOLOGY_LIST_BYTES, MAX_TOPOLOGY_LIST_ITEMS, TopoKind, TopologyResult, TopologyRoot, topology_for,
};
use serde_json::{Value, json};

const NS: &str = "shop";
/// Marker carried by hostile bodies; must never surface in any output.
const MARKER: &str = "CS33-TOPOLOGY-MARKER";
/// Outer bound so a regression can never hang the suite.
const BOUND: Duration = Duration::from_secs(30);
const CALL_TIMEOUT: Duration = Duration::from_secs(8);
const SHORT: Duration = Duration::from_millis(500);
const FAST: Duration = Duration::from_secs(4);

const DEPLOYMENTS: &str = "/apis/apps/v1/namespaces/shop/deployments";
const STATEFULSETS: &str = "/apis/apps/v1/namespaces/shop/statefulsets";
const DAEMONSETS: &str = "/apis/apps/v1/namespaces/shop/daemonsets";
const REPLICASETS: &str = "/apis/apps/v1/namespaces/shop/replicasets";
const JOBS: &str = "/apis/batch/v1/namespaces/shop/jobs";
const CRONJOBS: &str = "/apis/batch/v1/namespaces/shop/cronjobs";
const PODS: &str = "/api/v1/namespaces/shop/pods";
const SERVICES: &str = "/api/v1/namespaces/shop/services";
const INGRESSES: &str = "/apis/networking.k8s.io/v1/namespaces/shop/ingresses";

// ---------------------------------------------------------------------------
// Fake API server (path routing, request log) — same shape as node_metrics_net.rs
// ---------------------------------------------------------------------------

#[derive(Clone)]
enum Reply {
    Respond {
        status: &'static str,
        body: Vec<u8>,
    },
    /// No answer at all (the caller's timeout must fire).
    Hang,
}

fn json_reply(status: &'static str, body: &Value) -> Reply {
    Reply::Respond {
        status,
        body: body.to_string().into_bytes(),
    }
}

struct Fake {
    port: u16,
    /// `"<METHOD> <path?query>"` per request.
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
    let path = target.split('?').next().unwrap_or_default();
    let reply = routes
        .iter()
        .find(|(p, _)| *p == path)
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
    ClusterConnection::from_client(client, "topology-test")
}

fn requests_of(fake: &Fake) -> Vec<String> {
    fake.requests.lock().expect("lock").clone()
}

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

fn list(items: Vec<Value>) -> Value {
    json!({ "apiVersion": "v1", "kind": "List", "metadata": { "resourceVersion": "1" }, "items": items })
}

fn ok(items: Vec<Value>) -> Reply {
    json_reply("200 OK", &list(items))
}

fn status_body(code: u16) -> Value {
    json!({
        "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "message": format!("{MARKER} must never surface"), "code": code
    })
}

fn owner(kind: &str, name: &str, uid: &str) -> Value {
    json!({ "apiVersion": "apps/v1", "kind": kind, "name": name, "uid": uid, "controller": true })
}

fn deployment() -> Value {
    json!({ "metadata": { "name": "web", "uid": "d-web", "labels": { "app": "web" } }, "spec": { "replicas": 1 } })
}

fn replicaset() -> Value {
    json!({ "metadata": { "name": "web-7d9", "uid": "rs-web",
        "ownerReferences": [owner("Deployment", "web", "d-web")] } })
}

fn pod() -> Value {
    json!({
        "metadata": { "name": "web-7d9-aaa", "uid": "p1", "labels": { "app": "web" },
            "ownerReferences": [owner("ReplicaSet", "web-7d9", "rs-web")] },
        "status": { "phase": "Running", "conditions": [ { "type": "Ready", "status": "True" } ] }
    })
}

fn service() -> Value {
    json!({ "metadata": { "name": "web", "uid": "s-web" }, "spec": { "selector": { "app": "web" } } })
}

fn ingress() -> Value {
    json!({
        "metadata": { "name": "web-ing", "uid": "i-web" },
        "spec": { "rules": [ { "http": { "paths": [ { "backend": { "service": { "name": "web" } } } ] } } ] }
    })
}

/// A full, healthy namespace: every kind answers.
fn healthy() -> Vec<(&'static str, Reply)> {
    vec![
        (DEPLOYMENTS, ok(vec![deployment()])),
        (STATEFULSETS, ok(vec![])),
        (DAEMONSETS, ok(vec![])),
        (REPLICASETS, ok(vec![replicaset()])),
        (JOBS, ok(vec![])),
        (CRONJOBS, ok(vec![])),
        (PODS, ok(vec![pod()])),
        (SERVICES, ok(vec![service()])),
        (INGRESSES, ok(vec![ingress()])),
    ]
}

fn replace(
    mut routes: Vec<(&'static str, Reply)>,
    path: &'static str,
    reply: Reply,
) -> Vec<(&'static str, Reply)> {
    for r in &mut routes {
        if r.0 == path {
            r.1 = reply.clone();
        }
    }
    routes
}

fn root() -> TopologyRoot {
    TopologyRoot {
        kind: TopoKind::Deployment,
        name: "web".to_owned(),
    }
}

async fn call(
    port: u16,
    namespace: &str,
    root: &TopologyRoot,
    timeout: Duration,
) -> Result<TopologyResult, K8xError> {
    tokio::time::timeout(BOUND, topology_for(&conn_for(port), namespace, root, timeout))
        .await
        .expect("bounded")
}

fn ids(out: &TopologyResult) -> Vec<String> {
    out.topology.nodes.iter().map(|n| n.id.clone()).collect()
}

/// The marker must not appear in ANY output surface of the result.
fn assert_no_marker(out: &TopologyResult) {
    let wire = serde_json::to_string(out).expect("ser");
    assert!(!wire.contains(MARKER), "marker leaked into JSON: {wire}");
    let debug = format!("{out:?}");
    assert!(!debug.contains(MARKER), "marker leaked into Debug: {debug}");
}

// ---------------------------------------------------------------------------
// Happy path + request shape
// ---------------------------------------------------------------------------

#[tokio::test]
async fn one_capped_namespaced_list_get_per_kind() {
    let fake = fake_api(healthy());
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT).await.expect("ok");
    assert!(out.unavailable.is_empty(), "{:?}", out.unavailable);
    let got = ids(&out);
    for id in [
        "Deployment/web",
        "ReplicaSet/web-7d9",
        "Pod/web-7d9-aaa",
        "Service/web",
        "Ingress/web-ing",
    ] {
        assert!(got.iter().any(|g| g == id), "missing {id}: {got:?}");
    }
    assert_eq!(out.topology.namespace, NS);
    assert_eq!(out.topology.root, "Deployment/web");

    let reqs = requests_of(&fake);
    assert_eq!(reqs.len(), 9, "exactly one GET per kind: {reqs:?}");
    for path in [
        DEPLOYMENTS,
        STATEFULSETS,
        DAEMONSETS,
        REPLICASETS,
        JOBS,
        CRONJOBS,
        PODS,
        SERVICES,
        INGRESSES,
    ] {
        let hits: Vec<&String> = reqs
            .iter()
            .filter(|r| r.starts_with(&format!("GET {path}?")))
            .collect();
        assert_eq!(hits.len(), 1, "{path}: {reqs:?}");
        assert!(
            hits[0].contains(&format!("limit={MAX_TOPOLOGY_LIST_ITEMS}")),
            "list must be capped: {}",
            hits[0]
        );
    }
    assert!(
        reqs.iter()
            .all(|r| r.starts_with("GET ") && r.contains("/namespaces/shop/")),
        "namespaced paths only, read-only: {reqs:?}"
    );
    assert_no_marker(&out);
}

#[test]
fn list_limit_constants_are_the_documented_values() {
    assert_eq!(MAX_TOPOLOGY_LIST_ITEMS, 500);
    assert_eq!(MAX_TOPOLOGY_LIST_BYTES, 16 * 1024 * 1024);
}

// ---------------------------------------------------------------------------
// A failing kind is data, not an error
// ---------------------------------------------------------------------------

#[tokio::test]
async fn forbidden_kind_is_unavailable_and_the_graph_is_still_built() {
    let fake = fake_api(replace(
        healthy(),
        SERVICES,
        json_reply("403 Forbidden", &status_body(403)),
    ));
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT)
        .await
        .expect("a 403 on one kind is not an Err");
    assert_eq!(out.unavailable, vec![TopoKind::Service]);
    let got = ids(&out);
    assert!(got.iter().any(|g| g == "Pod/web-7d9-aaa"), "{got:?}");
    assert!(got.iter().any(|g| g == "ReplicaSet/web-7d9"), "{got:?}");
    assert!(!got.iter().any(|g| g.starts_with("Service/")), "{got:?}");
    assert_no_marker(&out);
}

#[tokio::test]
async fn continue_token_puts_the_kind_in_unavailable() {
    // A page that says "there is more" is incomplete: never shown as complete.
    let paged = json!({
        "metadata": { "resourceVersion": "1", "continue": "opaque-token" },
        "items": [ pod() ]
    });
    let fake = fake_api(replace(healthy(), PODS, json_reply("200 OK", &paged)));
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT).await.expect("ok");
    assert_eq!(out.unavailable, vec![TopoKind::Pod]);
    assert!(
        !ids(&out).iter().any(|g| g.starts_with("Pod/")),
        "the incomplete page is not used"
    );
    assert!(ids(&out).iter().any(|g| g == "Deployment/web"));
    assert_no_marker(&out);
}

#[tokio::test]
async fn empty_continue_token_is_a_complete_list() {
    let page = json!({
        "metadata": { "resourceVersion": "1", "continue": "" },
        "items": [ pod() ]
    });
    let fake = fake_api(replace(healthy(), PODS, json_reply("200 OK", &page)));
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT).await.expect("ok");
    assert!(out.unavailable.is_empty(), "{:?}", out.unavailable);
    assert!(ids(&out).iter().any(|g| g.starts_with("Pod/")));
}

#[tokio::test]
async fn oversized_hostile_body_is_capped_and_unavailable() {
    let body = format!(
        r#"{{"items":[],"pad":"{MARKER}{}"}}"#,
        "x".repeat(MAX_TOPOLOGY_LIST_BYTES)
    );
    assert!(body.len() > MAX_TOPOLOGY_LIST_BYTES);
    let fake = fake_api(replace(
        healthy(),
        REPLICASETS,
        Reply::Respond {
            status: "200 OK",
            body: body.into_bytes(),
        },
    ));
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT).await.expect("ok");
    assert_eq!(out.unavailable, vec![TopoKind::ReplicaSet]);
    assert!(ids(&out).iter().any(|g| g == "Deployment/web"));
    assert_no_marker(&out);
}

#[tokio::test]
async fn garbage_body_is_unavailable() {
    let fake = fake_api(replace(
        healthy(),
        INGRESSES,
        Reply::Respond {
            status: "200 OK",
            body: format!("not json {MARKER}").into_bytes(),
        },
    ));
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT).await.expect("ok");
    assert_eq!(out.unavailable, vec![TopoKind::Ingress]);
    assert_no_marker(&out);
}

#[tokio::test]
async fn hanging_kind_times_out_into_unavailable() {
    let fake = fake_api(replace(healthy(), JOBS, Reply::Hang));
    let start = Instant::now();
    let out = call(fake.port, NS, &root(), SHORT).await.expect("ok");
    assert_eq!(out.unavailable, vec![TopoKind::Job]);
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
    assert!(ids(&out).iter().any(|g| g == "Deployment/web"));
}

#[tokio::test]
async fn unavailable_is_sorted_and_lists_every_failed_kind() {
    // Only deployments are routed; everything else is a 404 → unavailable.
    let fake = fake_api(vec![(DEPLOYMENTS, ok(vec![deployment()]))]);
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT).await.expect("ok");
    assert_eq!(
        out.unavailable,
        vec![
            TopoKind::Ingress,
            TopoKind::Service,
            TopoKind::StatefulSet,
            TopoKind::DaemonSet,
            TopoKind::CronJob,
            TopoKind::ReplicaSet,
            TopoKind::Job,
            TopoKind::Pod,
        ]
    );
    assert_eq!(ids(&out), vec!["Deployment/web".to_owned()]);
}

#[tokio::test]
async fn failing_root_kind_is_an_error_not_a_misleading_empty_graph() {
    let fake = fake_api(replace(
        healthy(),
        DEPLOYMENTS,
        json_reply("403 Forbidden", &status_body(403)),
    ));
    let err = call(fake.port, NS, &root(), CALL_TIMEOUT)
        .await
        .expect_err("root kind unavailable");
    assert!(!format!("{err:?}").contains(MARKER), "{err:?}");
}

// ---------------------------------------------------------------------------
// Validation before any request (design-review A9)
// ---------------------------------------------------------------------------

#[tokio::test]
async fn invalid_namespace_is_rejected_before_any_request() {
    let fake = fake_api(healthy());
    for bad in ["", "a/b", "shop?x=1", "UPPER", "../x", "a b"] {
        let err = call(fake.port, bad, &root(), CALL_TIMEOUT)
            .await
            .expect_err("invalid namespace");
        assert!(matches!(err, K8xError::IpcValidation(_)), "{bad:?}: {err:?}");
    }
    assert!(
        requests_of(&fake).is_empty(),
        "no request may be sent: {:?}",
        requests_of(&fake)
    );
}

#[tokio::test]
async fn invalid_root_name_is_rejected_before_any_request() {
    let fake = fake_api(healthy());
    let bad = TopologyRoot {
        kind: TopoKind::Pod,
        name: "../etc/passwd".to_owned(),
    };
    let err = call(fake.port, NS, &bad, CALL_TIMEOUT)
        .await
        .expect_err("bad root");
    match err {
        K8xError::IpcValidation(m) => {
            assert!(m.contains("root"), "{m}");
            assert!(!m.contains("passwd"), "never echoes the name: {m}");
        }
        other => panic!("expected IpcValidation, got {other:?}"),
    }
    assert!(requests_of(&fake).is_empty());
}

#[tokio::test]
async fn unknown_root_object_is_a_root_error() {
    let fake = fake_api(healthy());
    let missing = TopologyRoot {
        kind: TopoKind::Deployment,
        name: "nope".to_owned(),
    };
    let err = call(fake.port, NS, &missing, CALL_TIMEOUT)
        .await
        .expect_err("no such root");
    assert!(matches!(err, K8xError::IpcValidation(m) if m.contains("root")));
}

// ---------------------------------------------------------------------------
// Hostile content never reaches the output
// ---------------------------------------------------------------------------

#[tokio::test]
async fn hostile_names_labels_and_unknown_keys_never_surface() {
    let evil_pod = json!({
        "metadata": { "name": MARKER, "uid": "p-evil", "labels": { "app": "web" } },
        "status": { "phase": "Running" }
    });
    let ctl_pod = json!({
        "metadata": { "name": "bad\u{0007}pod", "uid": "p-ctl", "labels": { "app": "web" } },
        "status": { "phase": "Running" }
    });
    let good_pod = json!({
        "metadata": {
            "name": "web-7d9-aaa", "uid": "p1",
            "labels": { "app": "web", "evil": MARKER },
            "annotations": { "evil": MARKER },
            "ownerReferences": [owner("ReplicaSet", "web-7d9", "rs-web")]
        },
        "spec": { "containers": [ { "name": "c", "image": MARKER, "env": [ { "name": "A", "value": MARKER } ] } ] },
        "status": { "phase": "Running", "message": MARKER, "conditions": [ { "type": "Ready", "status": "True", "message": MARKER } ] },
        "evil": { "deep": [ MARKER, { "x": MARKER } ] }
    });
    let fake = fake_api(replace(healthy(), PODS, ok(vec![evil_pod, ctl_pod, good_pod])));
    let out = call(fake.port, NS, &root(), CALL_TIMEOUT).await.expect("ok");
    let pods: Vec<String> = ids(&out).into_iter().filter(|i| i.starts_with("Pod/")).collect();
    assert_eq!(
        pods,
        vec!["Pod/web-7d9-aaa".to_owned()],
        "invalid names are dropped"
    );
    assert_no_marker(&out);
}
