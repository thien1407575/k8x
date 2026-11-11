//! CS-18a acceptance tests — `/version` probe for the connection banner
//! (openspec/changes/cs-18a-shell-foundation/design.md §Rust). No cluster
//! needed: loopback fake API servers built on `std::net` (no new deps).

use std::io::{Read, Write};
use std::time::{Duration, Instant};

use k8s_openapi::apimachinery::pkg::version::Info;
use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::version::{MAX_VERSION_LEN, ServerVersion, sanitize_version, server_version};

/// Loopback server answering every request with one canned HTTP/1.1 response.
fn canned_server(status_line: &'static str, body: String) -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            // Read the request head (best effort; GET has no body).
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let response = format!(
                "HTTP/1.1 {status_line}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
        }
    });
    port
}

/// TCP server that accepts connections and never answers (half-open API server).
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
    ClusterConnection::from_client(client, "version-test")
}

fn info(git: &str, major: &str, minor: &str) -> Info {
    Info {
        git_version: git.to_owned(),
        major: major.to_owned(),
        minor: minor.to_owned(),
        ..Default::default()
    }
}

fn version_json(git: &str) -> String {
    serde_json::json!({
        "major": "1",
        "minor": "33",
        "gitVersion": git,
        "gitCommit": "deadbeef",
        "gitTreeState": "clean",
        "buildDate": "2026-01-01T00:00:00Z",
        "goVersion": "go1.24",
        "compiler": "gc",
        "platform": "linux/amd64"
    })
    .to_string()
}

// --- sanitize_version (pure) ---

#[test]
fn sanitize_keeps_a_plain_git_version() {
    assert_eq!(
        sanitize_version(&info("v1.33.2", "1", "33")),
        Some(ServerVersion {
            git_version: "v1.33.2".to_owned()
        })
    );
}

#[test]
fn sanitize_keeps_provider_suffixes() {
    let v = sanitize_version(&info("v1.30.4-eks-a737599", "1", "30+")).expect("usable");
    assert_eq!(v.git_version, "v1.30.4-eks-a737599");
}

#[test]
fn sanitize_strips_control_bidi_and_non_ascii_and_caps_length() {
    let hostile = format!("v1.2\u{202e}\u{1b}[31m\u{0}\u{7f} é{}", "a".repeat(500));
    let v = sanitize_version(&info(&hostile, "1", "2")).expect("still usable");
    assert!(
        v.git_version.chars().all(|c| c.is_ascii_graphic()),
        "only ASCII graphic chars may reach the banner: {:?}",
        v.git_version
    );
    assert!(v.git_version.starts_with("v1.2[31m"), "{:?}", v.git_version);
    assert!(v.git_version.chars().count() <= MAX_VERSION_LEN);
}

#[test]
fn sanitize_falls_back_to_major_minor() {
    let v = sanitize_version(&info("", "1", "30+")).expect("fallback");
    assert_eq!(v.git_version, "v1.30+");
}

#[test]
fn sanitize_fallback_parts_are_filtered_and_capped() {
    let v = sanitize_version(&info("\u{202e}\u{1b}", "1\u{1b}", "123456789012")).expect("fallback");
    assert!(v.git_version.chars().all(|c| c.is_ascii_graphic()));
    assert_eq!(v.git_version, "v1.12345678");
}

#[test]
fn sanitize_returns_none_when_nothing_is_displayable() {
    assert_eq!(sanitize_version(&info("", "", "")), None);
    assert_eq!(sanitize_version(&info("\u{202e}\u{0}", "\u{1b}", "")), None);
}

// --- server_version (fake API servers) ---

#[tokio::test]
async fn server_version_reads_the_fake_apiserver() {
    let port = canned_server("200 OK", version_json("v1.33.12"));
    let v = server_version(&conn_for(port), Duration::from_secs(5))
        .await
        .expect("version");
    assert_eq!(v.git_version, "v1.33.12");
}

#[tokio::test]
async fn server_version_sanitizes_a_hostile_server_string() {
    let hostile = format!("v9.9.9\u{1b}]8;;http://evil\u{7}{}", "x".repeat(10_000));
    let port = canned_server("200 OK", version_json(&hostile));
    let v = server_version(&conn_for(port), Duration::from_secs(5))
        .await
        .expect("version");
    assert!(v.git_version.chars().all(|c| c.is_ascii_graphic()));
    assert!(v.git_version.chars().count() <= MAX_VERSION_LEN);
    assert!(v.git_version.starts_with("v9.9.9"));
}

#[tokio::test]
async fn server_version_times_out_on_a_hung_server() {
    let port = hung_server();
    let started = Instant::now();
    let err = server_version(&conn_for(port), Duration::from_millis(300))
        .await
        .expect_err("hung server must time out");
    assert!(
        started.elapsed() < Duration::from_secs(3),
        "timeout not honoured: {:?}",
        started.elapsed()
    );
    match err {
        K8xError::K8s { code, reason, hint } => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "timeout");
            assert!(!hint.is_empty(), "hint must be actionable (D7)");
        }
        other => panic!("expected K8s timeout error, got {other:?}"),
    }
}

#[tokio::test]
async fn server_version_maps_403_without_leaking_the_body() {
    let body = serde_json::json!({
        "kind": "Status",
        "apiVersion": "v1",
        "status": "Failure",
        "message": "SECRET-BODY-MARKER-CS18 must not leak",
        "reason": "Forbidden",
        "code": 403
    })
    .to_string();
    let port = canned_server("403 Forbidden", body);
    let err = server_version(&conn_for(port), Duration::from_secs(5))
        .await
        .expect_err("403 is an error");
    let text = format!("{err} {err:?}");
    assert!(!text.contains("SECRET-BODY-MARKER-CS18"), "body leaked: {text}");
    match err {
        K8xError::K8s { code, .. } => assert_eq!(code, K8sErrorCode::Forbidden),
        other => panic!("expected K8s 403 error, got {other:?}"),
    }
}

#[tokio::test]
async fn server_version_rejects_an_empty_payload() {
    let port = canned_server(
        "200 OK",
        serde_json::json!({
            "major": "", "minor": "", "gitVersion": "", "gitCommit": "", "gitTreeState": "",
            "buildDate": "", "goVersion": "", "compiler": "", "platform": ""
        })
        .to_string(),
    );
    let err = server_version(&conn_for(port), Duration::from_secs(5))
        .await
        .expect_err("nothing displayable");
    match err {
        K8xError::K8s { code, reason, .. } => {
            assert_eq!(code, K8sErrorCode::Unknown);
            assert_eq!(reason, "invalid version response");
        }
        other => panic!("expected K8s error, got {other:?}"),
    }
}
