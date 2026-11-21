//! CS-H4 slice H4-1, finding H4-1 (G2-33-2a LOW-1): `MultiDocSession::apply`
//! re-resolves every body against the CURRENT discovery. A body without
//! `metadata.namespace` that resolves to a NAMESPACED kind at apply time (the
//! CRD changed scope between dry-run and apply) must fail closed as
//! `Failed { unresolved }`; it must never be applied into the namespace
//! `default`. Planner-written, READ-ONLY for the worker.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use k8x_kube::client::ClusterConnection;
use k8x_kube::discovery::{ApiResourceInfo, ClusterDiscovery};
use k8x_kube::manifest::ManifestOwner;
use k8x_kube::multidoc::{
    DocApplyOutcome, DocFailReason, MultiDocApplyRequest, MultiDocDryRunRequest, MultiDocSession,
};
use serde_json::{Value, json};

const BOUND: Duration = Duration::from_secs(30);
const TIMEOUT: Duration = Duration::from_secs(8);
const WIDGET: &str = "/apis/example.io/v1/widgets/w1";

struct Fake {
    port: u16,
    requests: Arc<Mutex<Vec<String>>>,
}

/// Loopback API server: `PATCH WIDGET?dryRun=All` -> 200, everything else -> 404.
fn fake_api() -> Fake {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    let requests = Arc::new(Mutex::new(Vec::new()));
    let log = Arc::clone(&requests);
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            let log = Arc::clone(&log);
            std::thread::spawn(move || serve(stream, &log));
        }
    });
    Fake { port, requests }
}

fn serve(mut stream: TcpStream, log: &Mutex<Vec<String>>) {
    let mut data = Vec::new();
    let mut buf = [0u8; 4096];
    let (head_end, content_len) = loop {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => data.extend_from_slice(&buf[..n]),
        }
        if let Some(pos) = data.windows(4).position(|w| w == b"\r\n\r\n") {
            let head = String::from_utf8_lossy(&data[..pos]).to_ascii_lowercase();
            let len = head
                .lines()
                .find_map(|l| {
                    l.strip_prefix("content-length:")
                        .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                })
                .unwrap_or(0);
            break (pos + 4, len);
        }
        if data.len() > 256 * 1024 {
            return;
        }
    };
    while data.len() < head_end + content_len {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => break,
            Ok(n) => data.extend_from_slice(&buf[..n]),
        }
    }
    let text = String::from_utf8_lossy(&data[..head_end]).into_owned();
    let first = text.lines().next().unwrap_or_default().to_owned();
    let mut parts = first.split(' ');
    let method = parts.next().unwrap_or_default().to_owned();
    let target = parts.next().unwrap_or_default().to_owned();
    log.lock().expect("lock").push(format!("{method} {target}"));
    let path = target.split('?').next().unwrap_or_default();
    let is_dry = target.contains("dryRun=All");
    let (status, body): (&str, Value) = if method == "PATCH" && path == WIDGET && is_dry {
        (
            "200 OK",
            json!({ "apiVersion": "example.io/v1", "kind": "Widget",
                "metadata": { "name": "w1", "uid": "u", "resourceVersion": "1" },
                "spec": { "size": 1 } }),
        )
    } else {
        (
            "404 Not Found",
            json!({ "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
                "reason": "NotFound", "message": "not found", "code": 404 }),
        )
    };
    let body = body.to_string();
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_retry = false;
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "multidoc-h4")
}

fn widget(namespaced: bool) -> ApiResourceInfo {
    ApiResourceInfo {
        group: "example.io".to_owned(),
        version: "v1".to_owned(),
        resource: "widgets".to_owned(),
        kind: "Widget".to_owned(),
        singular: String::new(),
        namespaced,
        verbs: ["get", "list", "create", "patch", "delete"]
            .iter()
            .map(|v| (*v).to_owned())
            .collect(),
        short_names: Vec::new(),
        categories: Vec::new(),
        preferred: true,
    }
}

fn discovery(namespaced: bool) -> ClusterDiscovery {
    ClusterDiscovery {
        resources: vec![widget(namespaced)],
        stale_group_versions: Vec::new(),
        skipped: 0,
        truncated: false,
        fetched_at: "2026-11-21T00:00:00Z".to_owned(),
    }
}

#[tokio::test]
async fn apply_fails_closed_when_a_namespaceless_body_became_namespaced() {
    let fake = fake_api();
    let session = MultiDocSession::new();
    let owner = ManifestOwner {
        window_label: "w1".to_owned(),
        cluster_id: "c1".to_owned(),
    };
    let request = MultiDocDryRunRequest {
        cluster_id: "c1".to_owned(),
        text: "apiVersion: example.io/v1\nkind: Widget\nmetadata:\n  name: w1\nspec:\n  size: 1\n".to_owned(),
        default_namespace: "shop".to_owned(),
        force: false,
    };
    // Dry-run while Widget is CLUSTER-scoped: no namespace is injected into the body.
    let dry = tokio::time::timeout(
        BOUND,
        session.dry_run(
            &conn_for(fake.port),
            1,
            &discovery(false),
            owner,
            &request,
            TIMEOUT,
        ),
    )
    .await
    .expect("bounded")
    .expect("dry-run");
    let confirm_id = dry.confirm_id.expect("a ready batch issues a ticket");

    // Apply after the CRD became NAMESPACED.
    let apply = MultiDocApplyRequest {
        cluster_id: "c1".to_owned(),
        confirm_id,
    };
    let done = tokio::time::timeout(
        BOUND,
        session.apply(&conn_for(fake.port), 1, &discovery(true), "w1", &apply, TIMEOUT),
    )
    .await
    .expect("bounded")
    .expect("apply returns a per-document result");

    assert_eq!((done.applied, done.failed), (0, 1));
    assert_eq!(
        done.documents.first().map(|d| d.outcome.clone()),
        Some(DocApplyOutcome::Failed {
            reason: DocFailReason::Unresolved
        }),
        "fail closed: the scope flip is unresolved, not a NotFound from a guessed namespace"
    );
    let requests = fake.requests.lock().expect("lock").clone();
    assert!(
        !requests.iter().any(|r| r.contains("/namespaces/default/")),
        "nothing may be sent to the namespace `default`: {requests:?}"
    );
    assert!(
        !requests
            .iter()
            .any(|r| r.starts_with("PATCH ") && !r.contains("dryRun=All")),
        "no real PATCH for an unresolved document: {requests:?}"
    );
}
