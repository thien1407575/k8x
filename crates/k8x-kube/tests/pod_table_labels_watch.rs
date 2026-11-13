//! CS-06b-2a acceptance test — `watch_pod_table_with` opt-in labels on kind
//! (integration; openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Rust).
//! Gate: `K8X_E2E=1` (set by `just it`). Never run against real clusters.
//! Run: `just kind-up && just it pod_table_labels_watch`.

use std::time::Duration;

use k8x_kube::client::ClusterConnection;
use k8x_kube::pod_table::{PodDelta, PodWatchOptions, PodWatchUpdate, watch_pod_table_with};
use k8x_kube::resources::ListRequest;

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

fn kube_system() -> ListRequest {
    ListRequest {
        namespace: Some("kube-system".into()),
        ..Default::default()
    }
}

/// Collect the upserts of the initial sync (until `ResyncDone`).
async fn initial_upserts(include_labels: bool) -> Vec<k8x_kube::pod_table::PodUpsert> {
    let conn = ClusterConnection::connect(None).await.expect("kind reachable");
    let (tx, mut rx) = tokio::sync::mpsc::channel(256);
    let task = tokio::spawn(async move {
        watch_pod_table_with(
            &conn,
            &kube_system(),
            PodWatchOptions::default(),
            include_labels,
            tx,
        )
        .await
    });
    let mut out = Vec::new();
    loop {
        let update = tokio::time::timeout(Duration::from_secs(30), rx.recv())
            .await
            .expect("update within 30s")
            .expect("channel open");
        match update {
            PodWatchUpdate::Delta(PodDelta::Upsert(u)) => out.push(*u),
            PodWatchUpdate::Delta(PodDelta::ResyncDone) => break,
            _ => {}
        }
    }
    drop(rx);
    let joined = tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .expect("watch ended within 5s of receiver drop")
        .expect("task not panicked");
    assert!(joined.is_ok(), "receiver drop is a clean stop: {joined:?}");
    out
}

#[tokio::test]
async fn pod_table_labels_watch_opt_in_carries_labels_default_does_not() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it pod_table_labels_watch`)");
        return;
    }
    let with = initial_upserts(true).await;
    assert!(!with.is_empty(), "kind always has kube-system pods");
    // Every kube-system pod of a kind cluster is labelled (component / k8s-app / tier).
    for u in &with {
        let labels = u
            .labels
            .as_ref()
            .expect("opt-in → labels present on every upsert");
        assert!(!labels.items.is_empty(), "{} has labels", u.row.name);
    }
    let without = initial_upserts(false).await;
    assert!(
        without.iter().all(|u| u.labels.is_none()),
        "default path never carries labels"
    );
}
