//! CS-18b acceptance tests — pending-connect registry
//! (openspec/changes/cs-18b-auth-wait/design.md §Registry — frozen).

use k8x_core::PendingConnects;

#[test]
fn begin_registers_one_attempt_per_window_and_context() {
    let mut reg = PendingConnects::new();
    let (a, superseded) = reg.begin("main", "eks-prod", "a");
    assert!(superseded.is_none());
    let (b, _) = reg.begin("main", "kind", "b");
    let (c, _) = reg.begin("pop-1", "eks-prod", "c");
    assert_eq!(reg.len(), 3, "same context in another window is independent");
    assert!(!reg.is_empty());
    assert!(a != b && b != c && a != c, "tickets are unique");
}

#[test]
fn begin_on_a_busy_key_supersedes_and_returns_the_old_handle() {
    let mut reg = PendingConnects::new();
    let (old, _) = reg.begin("main", "eks-prod", "first");
    let (new, superseded) = reg.begin("main", "eks-prod", "second");
    assert_eq!(superseded, Some("first"), "caller cancels the older attempt");
    assert_ne!(old, new);
    assert_eq!(reg.len(), 1);
    assert!(
        !reg.finish("main", "eks-prod", old),
        "a superseded attempt must never commit"
    );
    assert_eq!(
        reg.len(),
        1,
        "finishing a stale ticket must not remove the newer attempt"
    );
    assert!(reg.finish("main", "eks-prod", new));
    assert!(reg.is_empty());
}

#[test]
fn tickets_are_never_reused() {
    let mut reg = PendingConnects::new();
    let (a, _) = reg.begin("main", "eks-prod", ());
    assert!(reg.finish("main", "eks-prod", a));
    let (b, _) = reg.begin("main", "eks-prod", ());
    assert_ne!(a, b, "a late finish of an old attempt must never hit a newer one");
    assert!(!reg.finish("main", "eks-prod", a));
    assert_eq!(reg.len(), 1);
}

#[test]
fn cancel_removes_the_attempt_and_is_idempotent() {
    let mut reg = PendingConnects::new();
    let (t, _) = reg.begin("main", "eks-prod", "h");
    assert_eq!(reg.cancel("main", "eks-prod"), Some("h"));
    assert_eq!(reg.cancel("main", "eks-prod"), None);
    assert_eq!(reg.cancel("main", "never-started"), None);
    assert!(
        !reg.finish("main", "eks-prod", t),
        "a cancelled attempt must never commit"
    );
    assert!(reg.is_empty());
}

#[test]
fn cancel_is_scoped_to_the_window() {
    let mut reg = PendingConnects::new();
    let (_, _) = reg.begin("main", "eks-prod", "main-h");
    assert_eq!(
        reg.cancel("pop-1", "eks-prod"),
        None,
        "another window cannot cancel it"
    );
    assert_eq!(reg.len(), 1);
}

#[test]
fn current_context_attempt_uses_the_empty_key() {
    let mut reg = PendingConnects::new();
    let (t, _) = reg.begin("main", "", "current");
    assert_eq!(reg.len(), 1);
    assert!(reg.finish("main", "", t));
    let (_, _) = reg.begin("main", "", "current-2");
    assert_eq!(reg.cancel("main", ""), Some("current-2"));
}

#[test]
fn remove_window_returns_only_that_windows_attempts() {
    let mut reg = PendingConnects::new();
    let (t1, _) = reg.begin("main", "eks-prod", 1);
    let (_, _) = reg.begin("main", "kind", 2);
    let (t3, _) = reg.begin("pop-1", "eks-prod", 3);
    let mut gone = reg.remove_window("main");
    gone.sort_unstable();
    assert_eq!(gone, vec![1, 2]);
    assert_eq!(reg.len(), 1);
    assert!(
        !reg.finish("main", "eks-prod", t1),
        "reloaded window's attempt must never commit"
    );
    assert!(reg.finish("pop-1", "eks-prod", t3));
    assert!(reg.remove_window("main").is_empty(), "idempotent");
}
