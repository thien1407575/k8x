//! CS-02 acceptance tests — connect + list pods (integration, kind only).
//! Gate: `K8X_E2E=1` (set by `just it`). Never run against real clusters.

use k8x_kube::client::ClusterConnection;
use k8x_kube::resources::{ListRequest, list_pod_rows};

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

#[tokio::test]
async fn lists_pods_in_kube_system() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it get_pods`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    assert!(!conn.default_namespace().is_empty());
    let req = ListRequest {
        namespace: Some("kube-system".into()),
        ..Default::default()
    };
    let rows = list_pod_rows(&conn, &req).await.expect("list ok");
    assert!(!rows.is_empty(), "kind always has kube-system pods");
    assert!(rows.iter().all(|r| !r.status.is_empty()));
    assert!(rows.iter().all(|r| r.namespace == "kube-system"));
}

#[tokio::test]
async fn unknown_context_is_actionable_error() {
    if !e2e() {
        return;
    }
    let err = ClusterConnection::connect(Some("no-such-context-xyz"))
        .await
        .expect_err("must fail");
    let msg = err.to_string();
    assert!(
        msg.contains("no-such-context-xyz"),
        "error must name the context: {msg}"
    );
}

#[tokio::test]
async fn selector_no_match_is_empty_not_error() {
    if !e2e() {
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("kind");
    let req = ListRequest {
        namespace: Some("kube-system".into()),
        label_selector: Some("k8x.example/nonexistent=1".into()),
        ..Default::default()
    };
    let rows = list_pod_rows(&conn, &req).await.expect("empty ok");
    assert!(rows.is_empty());
}
