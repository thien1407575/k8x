//! CS-33 slice 33-2a network tests — G2-33-1 N1: the failure class of the
//! ROOT's own kind decides the error of `topology_for` (design §4 rule 11).
//! Implementer-written; loopback fake API server like `topology_net.rs`.
//!
//! - root kind answers 403  → `K8s { Forbidden }`
//! - root kind fails otherwise (500 / garbage) → `K8s { Unknown, "root kind unavailable" }`
//! - a NON-root kind answering 403 → still just `unavailable`, graph built.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

use k8x_core::{K8sErrorCode, K8xError};
use k8x_kube::client::ClusterConnection;
use k8x_kube::topology::{TopoKind, TopologyResult, TopologyRoot, topology_for};
use serde_json::{Value, json};

const MARKER: &str = "CS33-ROOT-MARKER";
const BOUND: Duration = Duration::from_secs(30);
const CALL_TIMEOUT: Duration = Duration::from_secs(4);

const DEPLOYMENTS: &str = "/apis/apps/v1/namespaces/shop/deployments";
const SERVICES: &str = "/api/v1/namespaces/shop/services";
const INGRESSES: &str = "/apis/networking.k8s.io/v1/namespaces/shop/ingresses";

/// What the fake answers for the ONE broken kind.
#[derive(Clone, Copy)]
enum Broken {
    Forbidden,
    ServerError,
    Garbage,
}

fn healthy_body(path: &str) -> Value {
    let items = if path.ends_with("/deployments") {
        vec![json!({ "metadata": { "name": "web", "uid": "d-web" } })]
    } else if path.ends_with("/services") {
        vec![
            json!({ "metadata": { "name": "web-svc", "uid": "s" }, "spec": { "selector": { "app": "web" } } }),
        ]
    } else {
        vec![]
    };
    json!({ "apiVersion": "v1", "kind": "List", "metadata": { "resourceVersion": "1" }, "items": items })
}

fn status_body(code: u16) -> String {
    json!({ "kind": "Status", "apiVersion": "v1", "metadata": {}, "status": "Failure",
        "message": format!("{MARKER} must never surface"), "code": code })
    .to_string()
}

fn serve(mut stream: TcpStream, broken: (&'static str, Broken)) {
    let mut head = Vec::new();
    let mut buf = [0u8; 1024];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        match stream.read(&mut buf) {
            Ok(0) | Err(_) => return,
            Ok(n) => head.extend_from_slice(&buf[..n]),
        }
    }
    let text = String::from_utf8_lossy(&head);
    let first = text.lines().next().unwrap_or_default().to_owned();
    let target = first.split(' ').nth(1).unwrap_or_default().to_owned();
    let path = target.split('?').next().unwrap_or_default();
    let (status, body) = if path == broken.0 {
        match broken.1 {
            Broken::Forbidden => ("403 Forbidden", status_body(403)),
            Broken::ServerError => ("500 Internal Server Error", status_body(500)),
            Broken::Garbage => ("200 OK", "not json at all".to_owned()),
        }
    } else {
        ("200 OK", healthy_body(path).to_string())
    };
    let head = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(head.as_bytes());
    let _ = stream.write_all(body.as_bytes());
    let _ = stream.flush();
}

fn fake_api(broken: (&'static str, Broken)) -> u16 {
    let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        for stream in listener.incoming().flatten() {
            std::thread::spawn(move || serve(stream, broken));
        }
    });
    port
}

fn conn_for(port: u16) -> ClusterConnection {
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let mut config = kube::Config::new(uri);
    config.default_retry = false;
    let client = kube::Client::try_from(config).expect("client");
    ClusterConnection::from_client(client, "topology-root-test")
}

async fn call(port: u16, root: &TopologyRoot) -> Result<TopologyResult, K8xError> {
    tokio::time::timeout(BOUND, topology_for(&conn_for(port), "shop", root, CALL_TIMEOUT))
        .await
        .expect("bounded")
}

fn root(kind: TopoKind, name: &str) -> TopologyRoot {
    TopologyRoot {
        kind,
        name: name.to_owned(),
    }
}

#[tokio::test]
async fn root_kind_403_is_forbidden_with_a_static_message() {
    let port = fake_api((DEPLOYMENTS, Broken::Forbidden));
    let err = call(port, &root(TopoKind::Deployment, "web"))
        .await
        .expect_err("root kind forbidden");
    match &err {
        K8xError::K8s { code, .. } => assert_eq!(*code, K8sErrorCode::Forbidden),
        other => panic!("expected K8s Forbidden, got {other:?}"),
    }
    assert!(
        !format!("{err:?}").contains(MARKER),
        "server text must never surface"
    );
}

#[tokio::test]
async fn root_kind_other_failures_are_unknown_root_kind_unavailable() {
    for broken in [Broken::ServerError, Broken::Garbage] {
        let port = fake_api((SERVICES, broken));
        let err = call(port, &root(TopoKind::Service, "web-svc"))
            .await
            .expect_err("root kind unavailable");
        match &err {
            K8xError::K8s { code, reason, .. } => {
                assert_eq!(*code, K8sErrorCode::Unknown);
                assert_eq!(reason, "root kind unavailable");
            }
            other => panic!("expected K8s Unknown, got {other:?}"),
        }
        assert!(!format!("{err:?}").contains(MARKER));
    }
}

#[tokio::test]
async fn a_non_root_kind_403_is_only_unavailable_and_the_graph_is_built() {
    let port = fake_api((INGRESSES, Broken::Forbidden));
    let out = call(port, &root(TopoKind::Deployment, "web"))
        .await
        .expect("graph built from the rest");
    assert_eq!(out.unavailable, vec![TopoKind::Ingress]);
    assert_eq!(out.topology.root, "Deployment/web");
    assert!(!format!("{out:?}").contains(MARKER));
}
