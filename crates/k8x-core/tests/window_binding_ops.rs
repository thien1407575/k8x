//! CS-23 slice 23-2a acceptance tests: behaviour behind `resolve_cluster`,
//! `cluster_disconnect` and `cluster_connect` (openspec/changes/
//! cs-23-window-per-cluster/tasks.md 23-2a). Planner-owned: READ-ONLY for the
//! implementer. Pure `k8x_core::window` logic (k8x-app has no test targets).

use k8x_core::window::Released;
use k8x_core::{WindowError, WindowManager};

/// main -> `alpha`, cw-1 -> `beta`.
fn two_windows() -> WindowManager {
    let mut m = WindowManager::new(4);
    m.register_main().expect("main");
    let cw1 = m.allocate().expect("cw-1");
    assert_eq!(cw1, "cw-1");
    m.bind("main", "alpha").expect("bind main");
    m.bind("cw-1", "beta").expect("bind cw-1");
    m
}

// ---- resolve_owned ----------------------------------------------------------

#[test]
fn resolve_owned_bound_match_returns_owned_binding() {
    let mut m = two_windows();
    let owned: String = m.resolve_owned("main", "alpha").expect("bound match");
    assert_eq!(owned, "alpha");
    // Owned: usable after the manager is mutated (guard dropped).
    m.unbind("main").expect("unbind");
    assert_eq!(owned, "alpha");
}

#[test]
fn resolve_owned_unbound_unknown_and_mismatch_are_distinct_errors() {
    let mut m = WindowManager::new(4);
    m.register_main().expect("main");
    assert_eq!(m.resolve_owned("main", "alpha"), Err(WindowError::NotBound));
    assert_eq!(m.resolve_owned("cw-9", "alpha"), Err(WindowError::UnknownWindow));
    m.bind("main", "alpha").expect("bind");
    assert_eq!(m.resolve_owned("main", "beta"), Err(WindowError::ClusterMismatch));
    assert_eq!(m.resolve_owned("main", ""), Err(WindowError::ClusterMismatch));
}

#[test]
fn resolve_owned_f1_other_windows_cluster_is_rejected() {
    let m = two_windows();
    // cw-1 (bound to beta) claims alpha, the cluster of `main`.
    assert_eq!(
        m.resolve_owned("cw-1", "alpha"),
        Err(WindowError::ClusterMismatch)
    );
    assert_eq!(m.resolve_owned("main", "beta"), Err(WindowError::ClusterMismatch));
}

#[test]
fn terminal_context_comes_from_binding_not_from_client() {
    // terminal_open resolves `request.contextName` as the claim; a context the
    // window is not bound to must never reach the kubeconfig overlay.
    let mut m = two_windows();
    assert_eq!(
        m.resolve_owned("cw-1", "alpha"),
        Err(WindowError::ClusterMismatch)
    );
    assert_eq!(m.resolve_owned("cw-1", "beta").as_deref(), Ok("beta"));
    // After a rebind the old context claim is dead (atomic).
    m.bind("cw-1", "gamma").expect("rebind");
    assert_eq!(m.resolve_owned("cw-1", "beta"), Err(WindowError::ClusterMismatch));
    assert_eq!(m.resolve_owned("cw-1", "gamma").as_deref(), Ok("gamma"));
}

// ---- release_for_disconnect --------------------------------------------------

#[test]
fn disconnect_sole_window_unbinds_and_orphans() {
    let mut m = two_windows();
    let r = m.release_for_disconnect("main", "alpha").expect("disconnect");
    assert_eq!(
        r,
        Released {
            cluster: Some("alpha".to_owned()),
            cluster_orphaned: true
        }
    );
    assert_eq!(m.cluster_of("main"), None, "window stays registered, unbound");
    assert!(m.is_registered("main"));
    assert_eq!(m.cluster_of("cw-1"), Some("beta"), "other window untouched");
}

#[test]
fn disconnect_shared_cluster_is_not_orphaned_until_last_window() {
    let mut m = two_windows();
    m.bind("cw-1", "alpha").expect("share alpha");
    let first = m.release_for_disconnect("main", "alpha").expect("first");
    assert_eq!(first.cluster.as_deref(), Some("alpha"));
    assert!(
        !first.cluster_orphaned,
        "cw-1 still holds alpha: keep the connection"
    );
    assert_eq!(m.resolve_owned("cw-1", "alpha").as_deref(), Ok("alpha"));
    let last = m.release_for_disconnect("cw-1", "alpha").expect("last");
    assert!(last.cluster_orphaned, "last window out: caller may disconnect");
}

#[test]
fn disconnect_with_foreign_cluster_id_fails_and_changes_nothing() {
    let mut m = two_windows();
    // F1: cw-1 asks to disconnect `alpha`, which belongs to main.
    assert_eq!(
        m.release_for_disconnect("cw-1", "alpha"),
        Err(WindowError::ClusterMismatch)
    );
    assert_eq!(m.cluster_of("main"), Some("alpha"));
    assert_eq!(m.cluster_of("cw-1"), Some("beta"));
}

#[test]
fn disconnect_unbound_or_unknown_window_fails_closed() {
    let mut m = WindowManager::new(4);
    m.register_main().expect("main");
    assert_eq!(
        m.release_for_disconnect("main", "alpha"),
        Err(WindowError::NotBound)
    );
    assert_eq!(
        m.release_for_disconnect("cw-7", "alpha"),
        Err(WindowError::UnknownWindow)
    );
}

#[test]
fn disconnect_twice_second_call_is_not_bound() {
    let mut m = two_windows();
    m.release_for_disconnect("main", "alpha").expect("first");
    assert_eq!(
        m.release_for_disconnect("main", "alpha"),
        Err(WindowError::NotBound)
    );
}

#[test]
fn disconnect_errors_do_not_echo_names() {
    let mut m = two_windows();
    let e = m.release_for_disconnect("cw-1", "alpha").expect_err("mismatch");
    let text = e.to_string();
    assert!(!text.contains("alpha") && !text.contains("beta") && !text.contains("cw-1"));
}

// ---- shares_cluster ----------------------------------------------------------

#[test]
fn shares_cluster_is_true_only_for_other_bound_windows() {
    let mut m = two_windows();
    assert!(!m.shares_cluster("main", "alpha"), "only main holds alpha");
    assert!(
        m.shares_cluster("main", "beta"),
        "cw-1 holds beta, seen from main"
    );
    m.bind("cw-1", "alpha").expect("share");
    assert!(m.shares_cluster("main", "alpha"));
    assert!(m.shares_cluster("cw-1", "alpha"));
    m.unbind("cw-1").expect("unbind");
    assert!(!m.shares_cluster("main", "alpha"));
    assert!(!m.shares_cluster("nope", "gamma"));
}
