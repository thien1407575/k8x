//! CS-06 acceptance tests — `watch_pod_table` on kind (integration).
//! Gate: `K8X_E2E=1` (set by `just it`). Never run against real clusters.
//! Run: `just kind-up && just it pod_table_watch`.

use std::time::Duration;

use k8x_kube::client::ClusterConnection;
use k8x_kube::pod_table::{PodDelta, PodWatchOptions, PodWatchUpdate, watch_pod_table};
use k8x_kube::resources::ListRequest;

fn e2e() -> bool {
    std::env::var("K8X_E2E").is_ok()
}

async fn next(rx: &mut tokio::sync::mpsc::Receiver<PodWatchUpdate>) -> PodWatchUpdate {
    tokio::time::timeout(Duration::from_secs(30), rx.recv())
        .await
        .expect("update within 30s")
        .expect("channel open")
}

fn kube_system() -> ListRequest {
    ListRequest {
        namespace: Some("kube-system".into()),
        ..Default::default()
    }
}

#[tokio::test]
async fn pod_table_watch_initial_sync_then_live_and_clean_stop() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it pod_table_watch`)");
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("kind reachable");
    let (tx, mut rx) = tokio::sync::mpsc::channel(256);
    let task =
        tokio::spawn(
            async move { watch_pod_table(&conn, &kube_system(), PodWatchOptions::default(), tx).await },
        );

    assert_eq!(next(&mut rx).await, PodWatchUpdate::Delta(PodDelta::ResyncStart));
    let mut upserts = 0;
    loop {
        match next(&mut rx).await {
            PodWatchUpdate::Delta(PodDelta::Upsert(u)) => {
                assert!(!u.uid.is_empty());
                assert_eq!(u.row.namespace, "kube-system");
                upserts += 1;
            }
            PodWatchUpdate::Delta(PodDelta::ResyncDone) => break,
            other => panic!("unexpected update during initial sync: {other:?}"),
        }
    }
    assert!(upserts > 0, "kind always has kube-system pods");
    assert_eq!(next(&mut rx).await, PodWatchUpdate::Live);

    drop(rx); // unsubscribe → watch must end promptly (no task leak)
    let joined = tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .expect("watch ended within 5s of receiver drop")
        .expect("task not panicked");
    assert!(joined.is_ok(), "receiver drop is a clean stop: {joined:?}");
}

#[tokio::test]
async fn pod_table_watch_size_gate_stops_before_watching() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it pod_table_watch`)");
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("kind reachable");
    let (tx, mut rx) = tokio::sync::mpsc::channel(256);
    let opts = PodWatchOptions {
        threshold: 1,
        allow_large: false,
    };
    let result = watch_pod_table(&conn, &kube_system(), opts, tx).await;
    assert!(result.is_ok(), "size gate is not an error: {result:?}");
    match next(&mut rx).await {
        PodWatchUpdate::TooLarge { count, limit } => {
            assert_eq!(limit, 1);
            assert!(count > 1);
        }
        other => panic!("expected TooLarge first, got {other:?}"),
    }
}

#[tokio::test]
async fn pod_table_watch_bad_selector_is_fatal_and_sanitized() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it pod_table_watch`)");
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("kind reachable");
    let (tx, _rx) = tokio::sync::mpsc::channel(256);
    let req = ListRequest {
        namespace: Some("kube-system".into()),
        // Syntactically valid for our boundary check, rejected by the apiserver.
        field_selector: Some("spec.notAField=x".into()),
        ..Default::default()
    };
    let opts = PodWatchOptions {
        threshold: 2000,
        allow_large: true,
    };
    let err = tokio::time::timeout(Duration::from_secs(30), watch_pod_table(&conn, &req, opts, tx))
        .await
        .expect("fatal error within 30s (must not retry forever)")
        .expect_err("apiserver rejects the field selector");
    // 400 has no dedicated K8sErrorCode (→ Unknown); reason token comes from
    // the Status, the hint is selector-specific (design.md §Errors).
    match &err {
        k8x_core::K8xError::K8s { reason, hint, .. } => {
            assert_eq!(reason, "BadRequest");
            assert!(
                hint.contains("selector"),
                "hint must point at the selector: {hint}"
            );
        }
        other => panic!("expected K8xError::K8s, got {other:?}"),
    }
    let msg = err.to_string();
    assert!(
        !msg.contains("spec.notAField"),
        "apiserver body must not be echoed: {msg}"
    );
}

#[tokio::test]
async fn pod_table_watch_rejects_invalid_namespace_without_network() {
    if !e2e() {
        eprintln!("SKIP: needs K8X_E2E=1 (run via `just it pod_table_watch`)");
        return;
    }
    let conn = ClusterConnection::connect(None).await.expect("kind reachable");
    let (tx, _rx) = tokio::sync::mpsc::channel(256);
    let req = ListRequest {
        namespace: Some("default/secrets?".into()),
        ..Default::default()
    };
    let err = watch_pod_table(&conn, &req, PodWatchOptions::default(), tx)
        .await
        .expect_err("path-injection namespace must be rejected");
    assert!(err.to_string().contains("invalid namespace"), "{err}");
}
