//! CS-H1 item 6 variant (A) acceptance tests — capped ERROR-body read
//! (openspec/changes/cs-h1-response-hardening/design.md §6).
//!
//! Today every 4xx/5xx body is collected UNCAPPED inside kube-client's
//! `handle_api_errors` (before `request_stream` returns), so a server that
//! stalls an error body pins the call until the caller's timeout and a large
//! one is buffered whole. Variant (A) replaces `request_stream` with
//! `Client::send` + an own capped body read; it needs a DIRECT dependency on
//! `http-body` (or `http-body-util`) — a maintainer decision.
//!
//! Every test here is `#[ignore]`d until the maintainer approves (A):
//! integrity justification in design.md §6 (label `integrity-ack`). When (A)
//! is approved the implementer removes the `#[ignore]` attributes in the same
//! commit that adds the dependency — never earlier.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery, discover};
use k8x_kube::events::pod_events;
use k8x_kube::metrics::{UnavailableReason, fetch_pod_metrics};
use k8x_kube::table::{TableListRequest, list_table};

/// The caller's budget; a capped read must answer well before it.
const CALL_TIMEOUT: Duration = Duration::from_secs(6);
/// Upper bound for the answer once the error-body cap is reached.
const FAST: Duration = Duration::from_secs(3);

/// Every request: `403` + `Content-Length: 64 MiB`; 256 KiB of junk are sent
/// at once, then the body stalls (30 s). A capped reader stops at its cap and
/// classifies on the HTTP status alone.
fn stalled_error_server() -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || stall(stream));
        }
    });
    port
}

fn stall(mut stream: TcpStream) {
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
    let head = format!(
        "HTTP/1.1 403 Forbidden\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        64 * 1024 * 1024
    );
    if stream.write_all(head.as_bytes()).is_err() || stream.write_all(&vec![b'x'; 256 * 1024]).is_err() {
        return;
    }
    let _ = stream.flush();
    std::thread::sleep(Duration::from_secs(30));
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_namespace = "shop".to_owned();
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "h1-cap-test")
}

fn forbidden(err: &K8xError) -> bool {
    matches!(err, K8xError::K8s { code: K8sErrorCode::Forbidden, reason, .. } if reason == "http 403")
}

#[tokio::test]
#[ignore = "pending maintainer decision: http-body-util (CS-H1 item 6A)"]
async fn metrics_error_body_is_capped_not_awaited() {
    let conn = conn_for(stalled_error_server());
    let start = Instant::now();
    let got = fetch_pod_metrics(&conn, "shop", "web-1", CALL_TIMEOUT).await;
    assert_eq!(got, Err(UnavailableReason::Forbidden));
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
}

#[tokio::test]
#[ignore = "pending maintainer decision: http-body-util (CS-H1 item 6A)"]
async fn table_error_body_is_capped_not_awaited() {
    let conn = conn_for(stalled_error_server());
    let discovery = ClusterDiscovery {
        resources: vec![ApiResourceInfo {
            group: "cert-manager.io".into(),
            version: "v1".into(),
            resource: "certificates".into(),
            kind: "Certificate".into(),
            singular: "certificate".into(),
            namespaced: true,
            verbs: vec!["list".into()],
            short_names: vec![],
            categories: vec![],
            preferred: true,
        }],
        stale_group_versions: vec![],
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-12T10:00:00Z".into(),
    };
    let req = TableListRequest {
        cluster_id: "h1".into(),
        group: "cert-manager.io".into(),
        version: "v1".into(),
        resource: "certificates".into(),
        namespace: Some("shop".into()),
        ..Default::default()
    };
    let start = Instant::now();
    let err = list_table(&conn, &discovery, &req, CALL_TIMEOUT)
        .await
        .expect_err("403");
    assert!(forbidden(&err), "{err:?}");
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
}

#[tokio::test]
#[ignore = "pending maintainer decision: http-body-util (CS-H1 item 6A)"]
async fn discovery_error_body_is_capped_not_awaited() {
    let conn = conn_for(stalled_error_server());
    let start = Instant::now();
    let err = discover(&conn, CALL_TIMEOUT).await.expect_err("403");
    assert!(forbidden(&err), "{err:?}");
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
}

#[tokio::test]
#[ignore = "pending maintainer decision: http-body-util (CS-H1 item 6A)"]
async fn events_error_body_is_capped_not_awaited() {
    let conn = conn_for(stalled_error_server());
    let start = Instant::now();
    let err = pod_events(&conn, "shop", "web-1", CALL_TIMEOUT)
        .await
        .expect_err("403");
    assert!(forbidden(&err), "{err:?}");
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
}
