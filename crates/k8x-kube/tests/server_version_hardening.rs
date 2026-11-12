//! CS-18a security-review hardening (L1): a 200 `/version` body that is not
//! an `Info` object must map to the static `invalid version response` error.
//! serde's decode error quotes the offending value, so mapping it through the
//! generic kube error path would carry server bytes across IPC in `reason`.

use std::io::{Read, Write};
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::version::server_version;

const MARKER: &str = "SECRET-MARKER-7f3a";

fn canned_200(body: String) -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        for mut stream in listener.incoming().flatten() {
            let mut buf = [0u8; 4096];
            let _ = stream.read(&mut buf);
            let response = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                body.len()
            );
            let _ = stream.write_all(response.as_bytes());
            let _ = stream.flush();
        }
    });
    port
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let client = kube::Client::try_from(kube::Config::new(uri)).expect("client");
    ClusterConnection::from_client(client, "version-hardening")
}

async fn assert_static_invalid(body: String) {
    let conn = conn_for(canned_200(body));
    let err = server_version(&conn, Duration::from_secs(5))
        .await
        .expect_err("a non-Info body must fail");
    match &err {
        K8xError::K8s { code, reason, .. } => {
            assert_eq!(*code, K8sErrorCode::Unknown);
            assert_eq!(reason, "invalid version response");
        }
        other => panic!("unexpected error variant: {other:?}"),
    }
    assert!(!format!("{err}").contains(MARKER), "Display leaks the body");
    assert!(!format!("{err:?}").contains(MARKER), "Debug leaks the body");
}

#[tokio::test]
async fn json_string_body_maps_to_static_invalid_version_response() {
    assert_static_invalid(format!("\"{MARKER}\u{202e}\u{1b}[31m\"")).await;
}

#[tokio::test]
async fn wrong_typed_field_body_maps_to_static_invalid_version_response() {
    assert_static_invalid(format!(
        "{{\"major\":1,\"minor\":[\"{MARKER}\"],\"gitVersion\":{{\"x\":\"{MARKER}\"}}}}"
    ))
    .await;
}
