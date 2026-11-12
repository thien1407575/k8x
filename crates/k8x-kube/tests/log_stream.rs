//! CS-15 acceptance tests — async log lines + pod containers for the UI
//! logs viewer (openspec/changes/cs-15-logs-viewer/design.md §Rust).
//!
//! No cluster needed: loopback fake API servers on `std::net` (no new deps).
//! The `e2e_*` tests are gated by `K8X_E2E=1` (`just it log_stream`).

use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use k8s_openapi::api::core::v1::Pod;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::log_stream::{
    CONTAINERS_TIMEOUT, ContainerInfo, ContainerKind, DEFAULT_CONTAINER_ANNOTATION, IPC_MAX_LINE_BYTES,
    LogLine, MAX_CONTAINERS, PodContainers, check_log_request, containers_of, pod_containers,
    split_timestamp, stream_log_lines,
};
use k8x_kube::logs::LogRequest;
use tokio::sync::mpsc;

const BOUND: Duration = Duration::from_secs(10);
const MARKER: &str = "SECRET-BODY-MARKER-CS15";

/// Loopback server: every request gets `status_line` + `body`; request heads
/// are recorded (first line only) and the connection count is tracked.
struct Fake {
    port: u16,
    requests: Arc<Mutex<Vec<String>>>,
}

fn fake_server(status_line: &'static str, content_type: &'static str, body: Vec<u8>) -> Fake {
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
                "HTTP/1.1 {status_line}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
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

/// Accepts connections and never answers (half-open API server).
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

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let client = kube::Client::try_from(kube::Config::new(uri)).expect("client");
    ClusterConnection::from_client(client, "log-stream-test")
}

fn req(pod: &str) -> LogRequest {
    LogRequest {
        namespace: "default".to_owned(),
        pod: pod.to_owned(),
        container: Some("app".to_owned()),
        tail: Some(10),
        follow: false,
        previous: false,
        since_secs: None,
        timestamps: true,
    }
}

/// Run `stream_log_lines` to completion (bounded) and collect every line.
async fn collect(
    conn: &ClusterConnection,
    r: &LogRequest,
    max: usize,
) -> (Result<(), K8xError>, Vec<LogLine>) {
    let (tx, mut rx) = mpsc::channel(1024);
    let res = tokio::time::timeout(BOUND, stream_log_lines(conn, r, max, tx))
        .await
        .unwrap_or_else(|_| Err(K8xError::IpcValidation("test bound elapsed".to_owned())));
    let mut out = Vec::new();
    while let Ok(line) = rx.try_recv() {
        out.push(line);
    }
    (res, out)
}

fn line(ts: Option<&str>, text: &str) -> LogLine {
    LogLine {
        ts: ts.map(str::to_owned),
        text: text.to_owned(),
    }
}

// --- pure helpers ---

#[test]
fn split_timestamp_recognises_apiserver_prefixes() {
    assert_eq!(
        split_timestamp("2026-11-12T10:00:00.123456789Z GET /healthz 200"),
        (Some("2026-11-12T10:00:00.123456789Z"), "GET /healthz 200")
    );
    assert_eq!(
        split_timestamp("2026-11-12T10:00:00Z x"),
        (Some("2026-11-12T10:00:00Z"), "x")
    );
    assert_eq!(
        split_timestamp("2026-11-12T10:00:00.5+02:00 y"),
        (Some("2026-11-12T10:00:00.5+02:00"), "y")
    );
    assert_eq!(
        split_timestamp("2026-11-12T10:00:00Z "),
        (Some("2026-11-12T10:00:00Z"), ""),
        "empty log line after the timestamp"
    );
}

#[test]
fn split_timestamp_leaves_other_lines_untouched() {
    for l in [
        "",
        "hello world",
        "2026-11-12 not-a-ts",
        "12345-11-12T10:00:00Z x",
        "2026-11-12T10:00:00Z",           // no space → not split
        "2026-11-12T10:00:00Z<script> x", // illegal char in token
        "ab26-11-12T10:00:00Z x",
        "2026-11-12X10:00:00Z x", // no `T`
    ] {
        assert_eq!(split_timestamp(l), (None, l), "{l:?}");
    }
}

#[test]
fn wire_bytes_counts_ts_and_text_utf8_bytes() {
    assert_eq!(line(None, "").wire_bytes(), 0);
    assert_eq!(line(None, "abc").wire_bytes(), 3);
    assert_eq!(line(Some("2026-11-12T10:00:00Z"), "é").wire_bytes(), 20 + 2);
}

#[test]
fn check_log_request_reuses_cs04_rules() {
    assert!(check_log_request(&req("web-1")).is_ok());
    for (r, field) in [
        (req("../x"), "pod"),
        (
            LogRequest {
                namespace: "NS".to_owned(),
                ..req("web-1")
            },
            "namespace",
        ),
        (
            LogRequest {
                container: Some("a/b".to_owned()),
                ..req("web-1")
            },
            "container",
        ),
    ] {
        match check_log_request(&r) {
            Err(e @ K8xError::Config { .. }) => {
                let msg = e.to_string();
                assert!(msg.contains(field), "names `{field}`: {msg}");
                assert!(msg.contains("DNS-1123"), "{msg}");
            }
            other => panic!("expected Config error for {field}, got {other:?}"),
        }
    }
}

#[test]
fn ipc_line_cap_is_16_kib() {
    assert_eq!(IPC_MAX_LINE_BYTES, 16 * 1024);
    assert_eq!(MAX_CONTAINERS, 64);
    assert_eq!(CONTAINERS_TIMEOUT, Duration::from_secs(10));
    assert_eq!(
        DEFAULT_CONTAINER_ANNOTATION,
        "kubectl.kubernetes.io/default-container"
    );
}

// --- stream_log_lines against a fake apiserver ---

#[tokio::test]
async fn streams_lines_splitting_timestamps_and_sends_the_right_query() {
    let mut body =
        b"2026-11-12T10:00:00.000000001Z hello\n2026-11-12T10:00:01Z world\r\nno-ts-line\n".to_vec();
    body.extend_from_slice(b"2026-11-12T10:00:02Z ");
    body.extend_from_slice(&[0xFF, b'!', b'\n']);
    let fake = fake_server("200 OK", "text/plain", body);
    let conn = conn_for(fake.port);
    let (res, lines) = collect(&conn, &req("web-1"), IPC_MAX_LINE_BYTES).await;
    assert!(res.is_ok(), "EOF → Ok: {res:?}");
    assert_eq!(
        lines,
        vec![
            line(Some("2026-11-12T10:00:00.000000001Z"), "hello"),
            line(Some("2026-11-12T10:00:01Z"), "world"),
            line(None, "no-ts-line"),
            line(Some("2026-11-12T10:00:02Z"), "\u{FFFD}!"),
        ]
    );
    let reqs = fake.requests.lock().expect("lock").clone();
    assert_eq!(reqs.len(), 1, "{reqs:?}");
    let r = &reqs[0];
    assert!(
        r.starts_with("GET /api/v1/namespaces/default/pods/web-1/log?"),
        "{r}"
    );
    assert!(r.contains("container=app"), "{r}");
    assert!(r.contains("tailLines=10"), "{r}");
    assert!(r.contains("timestamps=true"), "{r}");
}

#[tokio::test]
async fn over_cap_lines_are_chunked_never_dropped() {
    let mut body = vec![b'x'; 40];
    body.extend_from_slice(b"\nafter\n");
    let fake = fake_server("200 OK", "text/plain", body);
    let conn = conn_for(fake.port);
    let r = LogRequest {
        timestamps: false,
        ..req("web-1")
    };
    let (res, lines) = collect(&conn, &r, 16).await;
    assert!(res.is_ok(), "{res:?}");
    let texts: Vec<&str> = lines.iter().map(|l| l.text.as_str()).collect();
    assert_eq!(
        texts,
        vec![
            "xxxxxxxxxxxxxxxx …[truncated]",
            "xxxxxxxxxxxxxxxx …[truncated]",
            "xxxxxxxx",
            "after"
        ]
    );
    assert!(lines.iter().all(|l| l.ts.is_none()));
}

#[tokio::test]
async fn invalid_names_are_rejected_before_any_request() {
    let fake = fake_server("200 OK", "text/plain", b"never\n".to_vec());
    let conn = conn_for(fake.port);
    let (res, lines) = collect(&conn, &req("../etc"), IPC_MAX_LINE_BYTES).await;
    assert!(matches!(res, Err(K8xError::Config { .. })), "{res:?}");
    assert!(lines.is_empty());
    assert!(
        fake.requests.lock().expect("lock").is_empty(),
        "no request may be built from an invalid name (M1)"
    );
}

#[tokio::test]
async fn not_found_is_actionable_and_never_echoes_the_body() {
    let status = serde_json::json!({
        "kind": "Status", "apiVersion": "v1", "status": "Failure",
        "message": format!("pods \"web-1\" not found {MARKER}"),
        "reason": "NotFound", "code": 404
    })
    .to_string();
    let fake = fake_server("404 Not Found", "application/json", status.into_bytes());
    let conn = conn_for(fake.port);
    let (res, lines) = collect(&conn, &req("web-1"), IPC_MAX_LINE_BYTES).await;
    assert!(lines.is_empty());
    match res {
        Err(K8xError::K8s { code, hint, reason }) => {
            assert_eq!(code, K8sErrorCode::NotFound);
            assert!(hint.contains("web-1") && hint.contains("default"), "{hint}");
            assert!(!hint.contains(MARKER) && !reason.contains(MARKER), "body leaked");
        }
        other => panic!("expected K8s NotFound, got {other:?}"),
    }
}

#[tokio::test]
async fn dropped_receiver_ends_the_stream_with_ok() {
    let mut body = Vec::new();
    for i in 0..20_000 {
        body.extend_from_slice(format!("line {i}\n").as_bytes());
    }
    let fake = fake_server("200 OK", "text/plain", body);
    let conn = conn_for(fake.port);
    let (tx, mut rx) = mpsc::channel(1);
    let r = LogRequest {
        timestamps: false,
        ..req("web-1")
    };
    let started = Instant::now();
    let handle = tokio::spawn(async move { stream_log_lines(&conn, &r, IPC_MAX_LINE_BYTES, tx).await });
    let first = tokio::time::timeout(BOUND, rx.recv()).await.ok().flatten();
    assert_eq!(first.map(|l| l.text), Some("line 0".to_owned()));
    drop(rx); // session stopped
    let res = tokio::time::timeout(BOUND, handle)
        .await
        .expect("must return promptly once the receiver is gone")
        .expect("task joined");
    assert!(res.is_ok(), "receiver gone → Ok(()): {res:?}");
    assert!(started.elapsed() < BOUND);
}

// --- pod containers ---

fn pod_json(annotation: Option<&str>) -> serde_json::Value {
    let mut meta = serde_json::json!({ "name": "web-1", "namespace": "default" });
    if let Some(a) = annotation {
        meta["annotations"] = serde_json::json!({ DEFAULT_CONTAINER_ANNOTATION: a });
    }
    serde_json::json!({
        "apiVersion": "v1", "kind": "Pod", "metadata": meta,
        "spec": {
            "initContainers": [{ "name": "init-db", "image": "busybox" }],
            "containers": [
                { "name": "api", "image": "nginx", "env": [{ "name": "TOKEN", "value": MARKER }] },
                { "name": "sidecar", "image": "envoy" }
            ],
            "ephemeralContainers": [{ "name": "debugger", "image": "busybox" }]
        },
        "status": {
            "initContainerStatuses": [{ "name": "init-db", "restartCount": 1, "ready": true, "image": "busybox", "imageID": "" }],
            "containerStatuses": [
                { "name": "api", "restartCount": 3, "ready": true, "image": "nginx", "imageID": "" },
                { "name": "sidecar", "restartCount": -2, "ready": true, "image": "envoy", "imageID": "" }
            ]
        }
    })
}

fn pod(annotation: Option<&str>) -> Pod {
    serde_json::from_value(pod_json(annotation)).expect("pod fixture")
}

fn info(name: &str, kind: ContainerKind, restart_count: u32) -> ContainerInfo {
    ContainerInfo {
        name: name.to_owned(),
        kind,
        restart_count,
    }
}

#[test]
fn containers_are_ordered_main_init_ephemeral_with_restart_counts() {
    let pc = containers_of(&pod(Some("sidecar")));
    assert_eq!(
        pc,
        PodContainers {
            containers: vec![
                info("api", ContainerKind::Main, 3),
                info("sidecar", ContainerKind::Main, 0), // negative → 0
                info("init-db", ContainerKind::Init, 1),
                info("debugger", ContainerKind::Ephemeral, 0), // no status → 0
            ],
            default_container: Some("sidecar".to_owned()),
        }
    );
}

#[test]
fn default_container_falls_back_to_first_main() {
    for ann in [None, Some("missing"), Some("UPPER"), Some("")] {
        assert_eq!(
            containers_of(&pod(ann)).default_container.as_deref(),
            Some("api"),
            "annotation {ann:?}"
        );
    }
}

#[test]
fn untrusted_container_lists_are_filtered_and_capped() {
    let mut v = pod_json(None);
    v["spec"]["containers"] = serde_json::json!([
        { "name": "Bad/Name" }, { "name": "ok-1" }, { "name": "../x" }
    ]);
    v["spec"]["initContainers"] = serde_json::Value::Null;
    v["spec"]["ephemeralContainers"] = serde_json::Value::Null;
    let pc = containers_of(&serde_json::from_value(v).expect("pod"));
    assert_eq!(pc.containers, vec![info("ok-1", ContainerKind::Main, 0)]);
    assert_eq!(pc.default_container.as_deref(), Some("ok-1"));

    let mut many = pod_json(None);
    let list: Vec<serde_json::Value> = (0..100)
        .map(|i| serde_json::json!({ "name": format!("c{i}") }))
        .collect();
    many["spec"]["containers"] = serde_json::Value::Array(list);
    let pc = containers_of(&serde_json::from_value(many).expect("pod"));
    assert_eq!(pc.containers.len(), MAX_CONTAINERS);
    assert_eq!(pc.containers[0].name, "c0");
}

#[test]
fn pod_without_containers_has_no_default() {
    let mut v = pod_json(None);
    v["spec"]["containers"] = serde_json::json!([]);
    v["spec"]["initContainers"] = serde_json::Value::Null;
    v["spec"]["ephemeralContainers"] = serde_json::Value::Null;
    let pc = containers_of(&serde_json::from_value(v).expect("pod"));
    assert!(pc.containers.is_empty());
    assert_eq!(pc.default_container, None);
}

#[tokio::test]
async fn pod_containers_fetches_the_pod_and_drops_everything_else() {
    let fake = fake_server(
        "200 OK",
        "application/json",
        pod_json(None).to_string().into_bytes(),
    );
    let conn = conn_for(fake.port);
    let pc = tokio::time::timeout(
        BOUND,
        pod_containers(&conn, "default", "web-1", CONTAINERS_TIMEOUT),
    )
    .await
    .expect("bounded")
    .expect("ok");
    assert_eq!(pc.containers.len(), 4);
    assert_eq!(pc.default_container.as_deref(), Some("api"));
    let wire = serde_json::to_string(&pc).expect("ser");
    assert!(!wire.contains(MARKER), "env/image never leave the module: {wire}");
    assert!(!wire.contains("nginx"), "{wire}");
    let reqs = fake.requests.lock().expect("lock").clone();
    assert_eq!(reqs.len(), 1);
    assert!(
        reqs[0].starts_with("GET /api/v1/namespaces/default/pods/web-1"),
        "{}",
        reqs[0]
    );
}

#[tokio::test]
async fn pod_containers_is_bounded_by_its_timeout() {
    let conn = conn_for(hung_server());
    let started = Instant::now();
    let res = tokio::time::timeout(
        BOUND,
        pod_containers(&conn, "default", "web-1", Duration::from_millis(300)),
    )
    .await
    .expect("must not hang past its own timeout");
    assert!(started.elapsed() < Duration::from_secs(5));
    match res {
        Err(K8xError::K8s { code, reason, hint }) => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout");
            assert!(!hint.is_empty());
        }
        other => panic!("expected timeout, got {other:?}"),
    }
}

#[tokio::test]
async fn pod_containers_validates_names_before_any_request() {
    let fake = fake_server("200 OK", "application/json", b"{}".to_vec());
    let conn = conn_for(fake.port);
    for (ns, p) in [("default", "../x"), ("NS", "web-1"), ("default", "")] {
        let res = tokio::time::timeout(BOUND, pod_containers(&conn, ns, p, CONTAINERS_TIMEOUT))
            .await
            .expect("bounded");
        assert!(matches!(res, Err(K8xError::Config { .. })), "{ns}/{p}: {res:?}");
    }
    assert!(fake.requests.lock().expect("lock").is_empty());
}

// --- e2e on kind (K8X_E2E=1, `just it log_stream`) ---

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

#[tokio::test]
async fn e2e_streams_apiserver_lines_with_timestamps_and_lists_containers() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it log_stream`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let pods = k8x_kube::resources::list_pod_rows(
        &conn,
        &k8x_kube::resources::ListRequest {
            namespace: Some("kube-system".into()),
            ..Default::default()
        },
    )
    .await
    .expect("list");
    let api = pods
        .iter()
        .find(|p| p.name.starts_with("kube-apiserver"))
        .expect("kind has apiserver");
    let pc = pod_containers(&conn, "kube-system", &api.name, CONTAINERS_TIMEOUT)
        .await
        .expect("containers");
    assert_eq!(pc.default_container.as_deref(), Some("kube-apiserver"));
    let r = LogRequest {
        namespace: "kube-system".into(),
        pod: api.name.clone(),
        container: pc.default_container.clone(),
        tail: Some(5),
        follow: false,
        previous: false,
        since_secs: None,
        timestamps: true,
    };
    let (res, lines) = collect(&conn, &r, IPC_MAX_LINE_BYTES).await;
    assert!(res.is_ok(), "{res:?}");
    assert!(!lines.is_empty() && lines.len() <= 5, "tail=5: {}", lines.len());
    assert!(
        lines.iter().all(|l| l.ts.is_some()),
        "every first chunk carries a timestamp"
    );
}
