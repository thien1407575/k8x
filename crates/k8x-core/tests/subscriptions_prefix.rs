//! CS-15 acceptance tests — `SubscriptionRegistry::with_prefix` /
//! `count_where` (log sessions reuse the CS-06 registry;
//! openspec/changes/cs-15-logs-viewer/design.md §Registry).

use k8x_core::SubscriptionRegistry;

#[test]
fn with_prefix_issues_prefixed_ids_never_reused() {
    let mut reg: SubscriptionRegistry<u8> = SubscriptionRegistry::with_prefix(8, "l-");
    let a = reg.insert("c1", 1).expect("insert");
    let b = reg.insert("c1", 2).expect("insert");
    assert_eq!(a, "l-1");
    assert_eq!(b, "l-2");
    assert_eq!(reg.remove(&a), Some(1));
    let c = reg.insert("c1", 3).expect("insert");
    assert_eq!(c, "l-3", "ids are never reused");
}

#[test]
fn new_keeps_the_cs06_watch_prefix() {
    let mut reg: SubscriptionRegistry<u8> = SubscriptionRegistry::new(8);
    assert_eq!(reg.insert("c1", 1).expect("insert"), "w-1");
}

#[test]
fn with_prefix_still_enforces_the_per_cluster_cap() {
    let mut reg: SubscriptionRegistry<u8> = SubscriptionRegistry::with_prefix(2, "l-");
    reg.insert("c1", 1).expect("1st");
    reg.insert("c1", 2).expect("2nd");
    let err = reg.insert("c1", 3).expect_err("cap reached");
    assert!(err.to_string().contains("c1"), "names the cluster: {err}");
    assert!(reg.insert("c2", 4).is_ok(), "cap is per cluster");
}

#[test]
fn count_where_counts_matching_handles() {
    let mut reg: SubscriptionRegistry<(&'static str, u8)> = SubscriptionRegistry::with_prefix(8, "l-");
    reg.insert("c1", ("main", 1)).expect("insert");
    reg.insert("c2", ("main", 2)).expect("insert");
    reg.insert("c1", ("other", 3)).expect("insert");
    assert_eq!(reg.count_where(|h| h.0 == "main"), 2, "across clusters");
    assert_eq!(reg.count_where(|h| h.0 == "other"), 1);
    assert_eq!(reg.count_where(|h| h.0 == "none"), 0);
}
