//! CS-06 security-review hardening tests (HIGH-1, LOW-2) — no cluster needed.
//!
//! - a size-gate probe against a hung API server must not keep the feed alive
//!   once the receiver is gone (cap-rejected / unwatched subscription);
//! - `DeltaCoalescer` keeps dedupe semantics across drains (index rework).

use std::time::Duration;

use k8x_kube::client::ClusterConnection;
use k8x_kube::pod_table::{DeltaCoalescer, PodDelta, PodKey, PodWatchOptions, watch_pod_table};
use k8x_kube::resources::ListRequest;

/// TCP server that accepts connections and never answers (half-open API server).
fn hung_server() -> u16 {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").expect("bind loopback");
    let port = listener.local_addr().expect("local addr").port();
    std::thread::spawn(move || {
        let mut held = Vec::new();
        for stream in listener.incoming().flatten() {
            held.push(stream); // keep the socket open, never respond
        }
    });
    port
}

#[tokio::test]
async fn size_probe_on_hung_server_ends_when_receiver_dropped() {
    let port = hung_server();
    let uri = format!("http://127.0.0.1:{port}").parse().expect("valid uri");
    let client = kube::Client::try_from(kube::Config::new(uri)).expect("client");
    let conn = ClusterConnection::from_client(client, "hung-test");

    let (tx, rx) = tokio::sync::mpsc::channel(8);
    let req = ListRequest {
        namespace: Some("default".into()),
        ..Default::default()
    };
    let task =
        tokio::spawn(async move { watch_pod_table(&conn, &req, PodWatchOptions::default(), tx).await });

    tokio::time::sleep(Duration::from_millis(300)).await;
    drop(rx); // subscription rejected/unwatched → feed must stop, probe or not

    let joined = tokio::time::timeout(Duration::from_secs(5), task)
        .await
        .expect("feed ended within 5s of receiver drop (probe must race out.closed())")
        .expect("task not panicked");
    assert!(joined.is_ok(), "receiver drop is a clean stop: {joined:?}");
}

fn delete(uid: &str) -> PodDelta {
    PodDelta::Delete(PodKey { uid: uid.to_owned() })
}

#[test]
fn coalescer_does_not_merge_into_already_drained_entries() {
    let mut c = DeltaCoalescer::new(1);
    c.push(delete("a"));
    c.push(delete("b"));
    assert_eq!(c.drain_batch(), vec![delete("a")]);
    // "a" was already emitted: a new delta for it must be queued again.
    c.push(delete("a"));
    c.push(delete("b")); // still queued → merged in place
    assert_eq!(c.drain_batch(), vec![delete("b")]);
    assert_eq!(c.drain_batch(), vec![delete("a")]);
    assert!(c.is_empty());
}

#[test]
fn coalescer_never_merges_across_markers() {
    let mut c = DeltaCoalescer::new(500);
    c.push(delete("a"));
    c.push(PodDelta::ResyncStart);
    c.push(delete("a"));
    c.push(delete("a"));
    assert_eq!(
        c.drain_batch(),
        vec![delete("a"), PodDelta::ResyncStart, delete("a")]
    );
}

#[test]
fn coalescer_large_resync_is_not_quadratic() {
    // 50k distinct uids + one update each: O(n²) back-scanning took seconds
    // in debug builds; indexed dedupe must stay well under the bound.
    let n = 50_000;
    let start = std::time::Instant::now();
    let mut c = DeltaCoalescer::new(500);
    c.push(PodDelta::ResyncStart);
    for i in 0..n {
        c.push(delete(&format!("uid-{i}")));
    }
    for i in 0..n {
        c.push(delete(&format!("uid-{i}")));
    }
    let mut total = 0;
    loop {
        let batch = c.drain_batch();
        if batch.is_empty() {
            break;
        }
        total += batch.len();
    }
    assert_eq!(total, n + 1, "one entry per uid + the marker");
    assert!(
        start.elapsed() < Duration::from_secs(3),
        "coalescer too slow: {:?}",
        start.elapsed()
    );
}
