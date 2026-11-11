//! CS-06 acceptance tests — subscription registry
//! (openspec/changes/cs-06-live-table/design.md §Registry).

use std::collections::HashSet;

use k8x_core::{K8xError, SubscriptionRegistry};

#[test]
fn insert_returns_unique_non_empty_ids() {
    let mut reg = SubscriptionRegistry::new(16);
    let a = reg.insert("kind-a", 1u32).expect("under cap");
    let b = reg.insert("kind-a", 2u32).expect("under cap");
    let c = reg.insert("kind-b", 3u32).expect("under cap");
    let ids: HashSet<&String> = [&a, &b, &c].into_iter().collect();
    assert_eq!(ids.len(), 3);
    assert!(!a.is_empty());
    assert_eq!(reg.len(), 3);
    assert_eq!(reg.cluster_of(&b), Some("kind-a"));
    assert_eq!(reg.cluster_of(&c), Some("kind-b"));
}

#[test]
fn ids_are_never_reused_after_removal() {
    let mut reg = SubscriptionRegistry::new(16);
    let a = reg.insert("kind-a", ()).expect("under cap");
    assert!(reg.remove(&a).is_some());
    let b = reg.insert("kind-a", ()).expect("under cap");
    assert_ne!(a, b, "a stale unwatch must never hit a newer subscription");
}

#[test]
fn remove_is_idempotent() {
    let mut reg = SubscriptionRegistry::new(16);
    let a = reg.insert("kind-a", 7u8).expect("under cap");
    assert_eq!(reg.remove(&a), Some(7));
    assert_eq!(reg.remove(&a), None);
    assert_eq!(reg.remove("never-issued"), None);
    assert!(reg.is_empty());
    assert_eq!(reg.cluster_of(&a), None);
}

#[test]
fn remove_by_cluster_returns_only_that_clusters_handles() {
    let mut reg = SubscriptionRegistry::new(16);
    reg.insert("kind-a", "a1").expect("under cap");
    reg.insert("kind-b", "b1").expect("under cap");
    reg.insert("kind-a", "a2").expect("under cap");
    let mut gone = reg.remove_by_cluster("kind-a");
    gone.sort_unstable();
    assert_eq!(gone, vec!["a1", "a2"]);
    assert_eq!(reg.len(), 1);
    assert!(reg.remove_by_cluster("kind-a").is_empty());
}

#[test]
fn per_cluster_cap_is_enforced_with_actionable_error() {
    let mut reg = SubscriptionRegistry::new(2);
    reg.insert("kind-a", ()).expect("1");
    reg.insert("kind-a", ()).expect("2");
    match reg.insert("kind-a", ()) {
        Err(K8xError::IpcValidation(msg)) => {
            assert!(msg.contains("kind-a"), "names the cluster: {msg}");
            assert!(msg.contains('2'), "names the cap: {msg}");
        }
        other => panic!("expected cap error, got {other:?}"),
    }
    // Other clusters are unaffected.
    assert!(reg.insert("kind-b", ()).is_ok());
}
