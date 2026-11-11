//! CS-03 acceptance tests — watch pods (integration, kind only).
//! Gate: `K8X_E2E=1` (set by `just it`). Never run against real clusters.

use k8x_kube::client::ClusterConnection;
use k8x_kube::resources::ListRequest;
use k8x_kube::watch::{ResourceEventKind, watch_pods};

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

#[tokio::test]
async fn watch_emits_initial_applied_events() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it watch_pods`)");
        return;
    }
    let conn = ClusterConnection::connect(None)
        .await
        .expect("kind cluster reachable via KUBECONFIG set by `just it`");
    let (tx, mut rx) = tokio::sync::mpsc::channel(256);
    let req = ListRequest {
        namespace: Some("kube-system".into()),
        ..Default::default()
    };
    let task = tokio::spawn(async move { watch_pods(&conn, &req, tx).await });

    // Initial sync: watcher emits Applied for the existing set (kind always
    // has kube-system pods).
    let ev = tokio::time::timeout(std::time::Duration::from_secs(30), rx.recv())
        .await
        .expect("first event within 30s")
        .expect("channel open");
    assert_eq!(ev.kind, ResourceEventKind::Applied);
    assert_eq!(ev.namespace, "kube-system");
    assert!(!ev.name.is_empty());
    assert!(!ev.resource_version.is_empty());

    // DoD: receiver drop → watch_pods stops cleanly, no task leak.
    drop(rx);
    let finished = tokio::time::timeout(std::time::Duration::from_secs(5), task)
        .await
        .expect("watch task ends within 5s of receiver drop (no task leak)");
    finished
        .expect("task did not panic")
        .expect("watch_pods returns Ok(()) on receiver drop");
}
