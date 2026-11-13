//! CS-H1 item 6 variant (A) acceptance tests — capped ERROR-body read,
//! implemented by CS-H1c (openspec/changes/cs-h1c-error-body-cap/design.md
//! §1; superseded plan: cs-h1-response-hardening/design.md §6).
//!
//! Before CS-H1c every 4xx/5xx body was collected UNCAPPED inside
//! kube-client's `handle_api_errors` (before `request_stream` returns), so a
//! server that stalls an error body pinned the call until the caller's
//! timeout and a large one was buffered whole. CS-H1c reads metrics, table,
//! discovery and events bodies through `Client::send` + an own capped frame
//! read (`http-body`, DECISIONS #31): an error body is read up to
//! `MAX_ERROR_BODY_BYTES` (+1 to detect overflow) and classified by the HTTP
//! status code plus — only when the whole body fits the cap and its `code`
//! agrees with the HTTP status — the `Status.reason` token / `details.group`.
//!
//! The first four tests were written by the CS-H1 planner and kept ignored
//! until the maintainer approved the dependency (2026-11-13, DECISIONS #31);
//! the CS-H1c planner re-enabled them unchanged (design.md §Re-enabled tests).

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::{Duration, Instant};

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery, discover};
use k8x_kube::error::MAX_ERROR_BODY_BYTES;
use k8x_kube::events::pod_events;
use k8x_kube::metrics::{UnavailableReason, fetch_pod_metrics};
use k8x_kube::table::{TableListRequest, list_table};
use serde_json::json;

/// The caller's budget; a capped read must answer well before it.
const CALL_TIMEOUT: Duration = Duration::from_secs(6);
/// Upper bound for the answer once the error-body cap is reached.
const FAST: Duration = Duration::from_secs(3);
/// Marker carried by every server `message`; must never surface.
const MARKER: &str = "H1C-ERROR-BODY-MARKER";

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
async fn metrics_error_body_is_capped_not_awaited() {
    let conn = conn_for(stalled_error_server());
    let start = Instant::now();
    let got = fetch_pod_metrics(&conn, "shop", "web-1", CALL_TIMEOUT).await;
    assert_eq!(got, Err(UnavailableReason::Forbidden));
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
}

#[tokio::test]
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
async fn discovery_error_body_is_capped_not_awaited() {
    let conn = conn_for(stalled_error_server());
    let start = Instant::now();
    let err = discover(&conn, CALL_TIMEOUT).await.expect_err("403");
    assert!(forbidden(&err), "{err:?}");
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
}

#[tokio::test]
async fn events_error_body_is_capped_not_awaited() {
    let conn = conn_for(stalled_error_server());
    let start = Instant::now();
    let err = pod_events(&conn, "shop", "web-1", CALL_TIMEOUT)
        .await
        .expect_err("403");
    assert!(forbidden(&err), "{err:?}");
    assert!(start.elapsed() < FAST, "took {:?}", start.elapsed());
}

// ===========================================================================
// CS-H1c §1 — classification of a capped error body (added by the CS-H1c
// planner)
// ===========================================================================

/// Every request gets the same complete reply (`status` line + `body`).
fn reply_server(status: &'static str, content_type: &'static str, body: Vec<u8>) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let body = std::sync::Arc::new(body);
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let body = std::sync::Arc::clone(&body);
            std::thread::spawn(move || {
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
                    "HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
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

/// A `Status` JSON body of EXACTLY `len` bytes (message padded with `m`).
fn status_body_of_len(code: u16, reason: &str, group: &str, len: usize) -> Vec<u8> {
    let make = |pad: usize| {
        json!({
            "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
            "message": format!("{MARKER}{}", "m".repeat(pad)),
            "reason": reason, "code": code,
            "details": { "name": "web-1", "group": group, "kind": "pods" }
        })
        .to_string()
        .into_bytes()
    };
    let base = make(0).len();
    assert!(len >= base, "requested length below the minimal body");
    let body = make(len - base);
    assert_eq!(body.len(), len);
    body
}

fn small_status(code: u16, reason: &str) -> Vec<u8> {
    json!({
        "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "message": format!("{MARKER} must never be echoed"),
        "reason": reason, "code": code
    })
    .to_string()
    .into_bytes()
}

fn k8s_parts(err: &K8xError) -> (K8sErrorCode, String) {
    match err {
        K8xError::K8s { code, reason, .. } => (*code, reason.clone()),
        other => panic!("expected K8s error, got {other:?}"),
    }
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
            verbs: vec!["list".into()],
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
        namespace: Some("shop".into()),
        ..Default::default()
    }
}

async fn table_err(port: u16) -> K8xError {
    tokio::time::timeout(
        CALL_TIMEOUT + FAST,
        list_table(
            &conn_for(port),
            &certs_discovery(),
            &certs_request(),
            CALL_TIMEOUT,
        ),
    )
    .await
    .expect("bounded")
    .expect_err("error status")
}

#[test]
fn error_body_cap_is_64_kib() {
    assert_eq!(MAX_ERROR_BODY_BYTES, 64 * 1024);
}

#[tokio::test]
async fn regression_small_status_body_keeps_its_reason_token() {
    let port = reply_server(
        "403 Forbidden",
        "application/json",
        small_status(403, "Forbidden"),
    );
    let err = table_err(port).await;
    assert_eq!(k8s_parts(&err), (K8sErrorCode::Forbidden, "Forbidden".to_owned()));
    assert!(!format!("{err:?}").contains(MARKER), "{err:?}");
}

#[tokio::test]
async fn regression_status_body_exactly_at_the_cap_is_still_decoded() {
    let body = status_body_of_len(403, "Forbidden", "", MAX_ERROR_BODY_BYTES);
    let port = reply_server("403 Forbidden", "application/json", body);
    let err = table_err(port).await;
    assert_eq!(k8s_parts(&err), (K8sErrorCode::Forbidden, "Forbidden".to_owned()));
}

#[tokio::test]
async fn status_body_over_the_cap_is_classified_by_the_http_status_alone() {
    // One byte over the cap: the body is never decoded, so even a valid
    // token is not used (today kube reads it whole and echoes `Forbidden`).
    let body = status_body_of_len(403, "Forbidden", "", MAX_ERROR_BODY_BYTES + 1);
    let port = reply_server("403 Forbidden", "application/json", body);
    let err = table_err(port).await;
    assert_eq!(k8s_parts(&err), (K8sErrorCode::Forbidden, "http 403".to_owned()));

    // 410 over the cap: the table's continue-token fallback reason.
    let body = status_body_of_len(410, "GoneAway", "", MAX_ERROR_BODY_BYTES + 1);
    let port = reply_server("410 Gone", "application/json", body);
    let err = table_err(port).await;
    assert_eq!(k8s_parts(&err), (K8sErrorCode::Gone, "Expired".to_owned()));
}

#[tokio::test]
async fn body_code_never_overrides_the_http_status() {
    // HTTP 403 whose body claims 404/NotFound: the HTTP status wins and the
    // inconsistent body is ignored entirely (no reason token from it).
    let port = reply_server("403 Forbidden", "application/json", small_status(404, "NotFound"));
    let err = table_err(port).await;
    assert_eq!(k8s_parts(&err), (K8sErrorCode::Forbidden, "http 403".to_owned()));

    // Same for metrics: a 403 is Forbidden even if the body says 404 with
    // metrics-server details.
    let body = status_body_of_len(404, "NotFound", "metrics.k8s.io", 600);
    let port = reply_server("403 Forbidden", "application/json", body);
    let got = fetch_pod_metrics(&conn_for(port), "shop", "web-1", CALL_TIMEOUT).await;
    assert_eq!(got, Err(UnavailableReason::Forbidden));
}

#[tokio::test]
async fn regression_metrics_not_found_details_survive_the_capped_read() {
    // metrics-server's own NotFound (details.group = metrics.k8s.io) is
    // `NoSample`; a bare 404 is `MetricsApiUnavailable` (CS-17 contract).
    let body = status_body_of_len(404, "NotFound", "metrics.k8s.io", 600);
    let port = reply_server("404 Not Found", "application/json", body);
    let got = fetch_pod_metrics(&conn_for(port), "shop", "web-1", CALL_TIMEOUT).await;
    assert_eq!(got, Err(UnavailableReason::NoSample));

    let port = reply_server("404 Not Found", "text/plain", b"404 page not found".to_vec());
    let got = fetch_pod_metrics(&conn_for(port), "shop", "web-1", CALL_TIMEOUT).await;
    assert_eq!(got, Err(UnavailableReason::MetricsApiUnavailable));
}

#[tokio::test]
async fn metrics_details_over_the_cap_are_never_decoded() {
    // Over the cap: `details` are never decoded ⇒ a bare 404 (today kube
    // reads the whole body and finds metrics-server's group ⇒ `NoSample`).
    let body = status_body_of_len(404, "NotFound", "metrics.k8s.io", MAX_ERROR_BODY_BYTES + 1);
    let port = reply_server("404 Not Found", "application/json", body);
    let got = fetch_pod_metrics(&conn_for(port), "shop", "web-1", CALL_TIMEOUT).await;
    assert_eq!(got, Err(UnavailableReason::MetricsApiUnavailable));
}

#[tokio::test]
async fn regression_non_json_error_body_is_classified_by_the_http_status() {
    let port = reply_server(
        "500 Internal Server Error",
        "text/html",
        format!("<html>{MARKER}\u{1b}[31m</html>").into_bytes(),
    );
    let err = tokio::time::timeout(
        CALL_TIMEOUT + FAST,
        pod_events(&conn_for(port), "shop", "web-1", CALL_TIMEOUT),
    )
    .await
    .expect("bounded")
    .expect_err("500");
    assert_eq!(
        k8s_parts(&err),
        (K8sErrorCode::ServerError, "http 500".to_owned())
    );
    assert!(!format!("{err:?}").contains(MARKER), "{err:?}");
}
