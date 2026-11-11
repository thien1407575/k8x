//! CS-06 security-review hardening (MEDIUM-1): subscriptions owned by a
//! reloaded/closed window must be removable in one call.

use k8x_core::SubscriptionRegistry;

#[test]
fn remove_where_returns_only_matching_handles() {
    let mut reg = SubscriptionRegistry::new(16);
    reg.insert("kind-a", ("main", 1)).expect("under cap");
    reg.insert("kind-b", ("other", 2)).expect("under cap");
    reg.insert("kind-a", ("main", 3)).expect("under cap");

    let mut gone = reg.remove_where(|h| h.0 == "main");
    gone.sort_unstable();
    assert_eq!(gone, vec![("main", 1), ("main", 3)]);
    assert_eq!(reg.len(), 1);
    assert!(reg.remove_where(|h| h.0 == "main").is_empty());

    // Freed slots are reusable under the cap.
    let mut small = SubscriptionRegistry::new(1);
    small.insert("kind-a", "w").expect("1");
    assert!(small.insert("kind-a", "w").is_err());
    assert_eq!(small.remove_where(|h| *h == "w").len(), 1);
    small.insert("kind-a", "w").expect("slot freed");
}
