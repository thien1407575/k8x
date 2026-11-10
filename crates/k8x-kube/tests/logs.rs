//! CS-04 acceptance tests — pod logs (integration, kind only).
//! Gate: `K8X_E2E=1` (set by `just it`). Never run against real clusters.

use k8x_kube::client::ClusterConnection;
use k8x_kube::logs::{LogRequest, stream_logs};
use k8x_kube::resources::{ListRequest, list_pod_rows};

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

#[tokio::test]
async fn tails_apiserver_pod_logs() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it tails_apiserver_pod_logs`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    // kube-apiserver pod always has logs on kind.
    let pods = list_pod_rows(
        &conn,
        &ListRequest {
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
    let req = LogRequest {
        namespace: "kube-system".into(),
        pod: api.name.clone(),
        tail: Some(5),
        ..Default::default()
    };
    let mut count = 0usize;
    stream_logs(&conn, &req, |_| count += 1)
        .await
        .expect("stream ok");
    assert!(count <= 5, "tail=5 must cap lines");
}

#[tokio::test]
async fn missing_pod_is_actionable_error() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it missing_pod_is_actionable_error`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let req = LogRequest {
        namespace: "default".into(),
        pod: "no-such-pod-xyz".into(),
        ..Default::default()
    };
    let err = stream_logs(&conn, &req, |_| {})
        .await
        .expect_err("must fail");
    let msg = err.to_string();
    assert!(
        msg.contains("no-such-pod-xyz") && msg.to_lowercase().contains("not found"),
        "actionable not-found message: {msg}"
    );
}
