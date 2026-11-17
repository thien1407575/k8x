//! CS-23 slice 23-2b acceptance tests: window-scoped lifecycle + refcount
//! disconnect (openspec/changes/cs-23-window-per-cluster/tasks.md 23-2b).
//! Planner-owned: READ-ONLY for the implementer. Pure `k8x_core::window`
//! logic (k8x-app has no test targets). Tests that need the 23-2b decision
//! functions are RED against the stubs; the rest are regression pins.

use k8x_core::WindowManager;
use k8x_core::window::{CloseKind, ConnectPlan, Released, plan_connect};

fn manager() -> WindowManager {
    let mut m = WindowManager::new(8);
    m.register_main().expect("main");
    m
}

/// main + cw-1 + cw-2, all bound to `x`.
fn three_on_x() -> WindowManager {
    let mut m = manager();
    assert_eq!(m.allocate().expect("cw-1"), "cw-1");
    assert_eq!(m.allocate().expect("cw-2"), "cw-2");
    for w in ["main", "cw-1", "cw-2"] {
        m.bind(w, "x").expect("bind");
    }
    m
}

// ---- plan_connect (OQ-7 reuse, MAJOR-2) ---------------------------------------

#[test]
fn plan_reuses_a_live_connection_held_by_another_window() {
    assert_eq!(plan_connect(true, true), ConnectPlan::ReuseLive);
}

#[test]
fn plan_replaces_a_live_connection_nobody_else_holds() {
    assert_eq!(plan_connect(true, false), ConnectPlan::ConnectReplace);
}

#[test]
fn plan_connects_fresh_when_nothing_is_live() {
    assert_eq!(plan_connect(false, false), ConnectPlan::ConnectFresh);
    // A binding without a live connection (e.g. torn down) cannot be reused.
    assert_eq!(plan_connect(false, true), ConnectPlan::ConnectFresh);
}

#[test]
fn plan_inputs_follow_the_manager_shares_cluster() {
    let mut m = three_on_x();
    // Another window is bound: the live connection is shared -> reuse.
    assert_eq!(
        plan_connect(true, m.shares_cluster("cw-2", "x")),
        ConnectPlan::ReuseLive
    );
    m.unbind("main").expect("unbind");
    m.unbind("cw-1").expect("unbind");
    // cw-2 is alone on x: its own reconnect replaces.
    assert_eq!(
        plan_connect(true, m.shares_cluster("cw-2", "x")),
        ConnectPlan::ConnectReplace
    );
}

// ---- release_for_close: Destroyed ---------------------------------------------

#[test]
fn destroyed_sole_window_unregisters_and_orphans() {
    let mut m = manager();
    m.bind("main", "x").expect("bind");
    let r = m.release_for_close("main", CloseKind::Destroyed);
    assert_eq!(
        r,
        Released {
            cluster: Some("x".to_owned()),
            cluster_orphaned: true
        }
    );
    assert_eq!(r.orphaned_cluster(), Some("x"));
    assert!(!m.is_registered("main"), "Destroyed unregisters the window");
    assert!(m.windows_bound_to("x").is_empty());
}

#[test]
fn destroyed_shared_window_does_not_orphan() {
    let mut m = three_on_x();
    let r = m.release_for_close("cw-1", CloseKind::Destroyed);
    assert_eq!(r.cluster.as_deref(), Some("x"));
    assert!(!r.cluster_orphaned);
    assert_eq!(r.orphaned_cluster(), None);
    assert!(!m.is_registered("cw-1"));
    assert_eq!(
        m.windows_bound_to("x"),
        vec!["main".to_owned(), "cw-2".to_owned()]
    );
}

#[test]
fn destroyed_label_is_never_reused() {
    let mut m = manager();
    assert_eq!(m.allocate().expect("cw-1"), "cw-1");
    m.release_for_close("cw-1", CloseKind::Destroyed);
    assert!(!m.is_registered("cw-1"));
    assert_eq!(m.allocate().expect("next"), "cw-2");
}

#[test]
fn destroyed_unknown_label_is_a_no_op_default() {
    // review-23-1 (d): the hook still stops sessions; the release is a no-op.
    let mut m = three_on_x();
    assert_eq!(
        m.release_for_close("cw-9", CloseKind::Destroyed),
        Released::default()
    );
    assert_eq!(
        m.release_for_close("cw-9", CloseKind::Reload),
        Released::default()
    );
    assert_eq!(m.windows_bound_to("x").len(), 3);
}

#[test]
fn destroyed_twice_second_is_default() {
    let mut m = manager();
    m.bind("main", "x").expect("bind");
    let first = m.release_for_close("main", CloseKind::Destroyed);
    assert!(first.cluster_orphaned);
    assert_eq!(
        m.release_for_close("main", CloseKind::Destroyed),
        Released::default()
    );
}

// ---- release_for_close: Reload -------------------------------------------------

#[test]
fn reload_unbinds_but_keeps_the_registration() {
    let mut m = manager();
    m.bind("main", "x").expect("bind");
    let r = m.release_for_close("main", CloseKind::Reload);
    assert_eq!(r.orphaned_cluster(), Some("x"));
    assert!(m.is_registered("main"), "Reload keeps the window registered");
    assert_eq!(m.cluster_of("main"), None, "fail-closed: unbound after reload");
    // The reloaded UI reconnects through the normal path.
    m.bind("main", "x").expect("rebind after reload");
}

#[test]
fn reload_of_a_shared_window_does_not_orphan() {
    let mut m = three_on_x();
    let r = m.release_for_close("cw-2", CloseKind::Reload);
    assert_eq!(r.cluster.as_deref(), Some("x"));
    assert!(!r.cluster_orphaned);
    assert!(m.is_registered("cw-2"));
    assert_eq!(m.cluster_of("cw-2"), None);
}

#[test]
fn reload_of_an_unbound_registered_window_is_default_and_stays_registered() {
    let mut m = manager();
    assert_eq!(
        m.release_for_close("main", CloseKind::Reload),
        Released::default()
    );
    assert!(m.is_registered("main"));
}

// ---- refcount model -------------------------------------------------------------

#[test]
fn connection_is_orphaned_only_when_the_last_window_leaves() {
    let mut m = three_on_x();
    // A mix of the three ways a window can leave a cluster.
    assert_eq!(
        m.release_for_close("cw-1", CloseKind::Destroyed)
            .orphaned_cluster(),
        None
    );
    assert_eq!(
        m.release_for_disconnect("main", "x")
            .expect("disconnect")
            .orphaned_cluster(),
        None
    );
    assert_eq!(
        m.release_for_close("cw-2", CloseKind::Reload).orphaned_cluster(),
        Some("x"),
        "the last holder orphans it exactly once"
    );
    assert!(m.windows_bound_to("x").is_empty());
}

#[test]
fn closing_after_disconnect_does_not_orphan_twice() {
    let mut m = manager();
    m.bind("main", "x").expect("bind");
    let d = m.release_for_disconnect("main", "x").expect("disconnect");
    assert!(d.cluster_orphaned);
    let r = m.release_for_close("main", CloseKind::Destroyed);
    assert_eq!(r, Released::default(), "already unbound: nothing to disconnect");
    assert!(!m.is_registered("main"));
}

// ---- rebind outcome (OQ-10, MINOR-1) ---------------------------------------------

#[test]
fn rebind_sole_window_reports_rebound_and_orphaned_previous() {
    let mut m = manager();
    m.bind("main", "a").expect("bind");
    let out = m.bind("main", "b").expect("rebind");
    assert!(out.rebound(), "A -> B must stop the window's sessions on A");
    assert_eq!(out.orphaned_previous(), Some("a"));
}

#[test]
fn rebind_shared_previous_is_rebound_but_not_orphaned() {
    let mut m = manager();
    m.allocate().expect("cw-1");
    m.bind("main", "a").expect("bind");
    m.bind("cw-1", "a").expect("bind");
    let out = m.bind("main", "b").expect("rebind");
    assert!(out.rebound());
    assert_eq!(out.orphaned_previous(), None, "cw-1 still holds a");
}

#[test]
fn first_bind_and_idempotent_rebind_are_not_rebound() {
    let mut m = manager();
    let first = m.bind("main", "a").expect("first bind");
    assert!(!first.rebound());
    assert_eq!(first.orphaned_previous(), None);
    let again = m.bind("main", "a").expect("same cluster");
    assert!(!again.rebound());
    assert_eq!(again.orphaned_previous(), None);
}

// ---- cluster_list visibility (MINOR-2) --------------------------------------------

fn all_clusters() -> Vec<String> {
    ["alpha", "beta", "gamma"]
        .iter()
        .map(|s| (*s).to_owned())
        .collect()
}

#[test]
fn cluster_list_shows_only_the_callers_binding() {
    let mut m = manager();
    m.allocate().expect("cw-1");
    m.bind("main", "alpha").expect("bind");
    m.bind("cw-1", "beta").expect("bind");
    assert_eq!(
        m.visible_clusters("main", &all_clusters()),
        vec!["alpha".to_owned()]
    );
    assert_eq!(
        m.visible_clusters("cw-1", &all_clusters()),
        vec!["beta".to_owned()]
    );
}

#[test]
fn cluster_list_is_empty_for_unbound_or_unknown_windows() {
    let mut m = manager();
    assert!(m.visible_clusters("main", &all_clusters()).is_empty());
    assert!(m.visible_clusters("cw-9", &all_clusters()).is_empty());
    m.bind("main", "alpha").expect("bind");
    m.release_for_close("main", CloseKind::Reload);
    assert!(m.visible_clusters("main", &all_clusters()).is_empty());
}

#[test]
fn cluster_list_hides_a_binding_that_is_not_connected() {
    let mut m = manager();
    m.bind("main", "ghost").expect("bind");
    assert!(m.visible_clusters("main", &all_clusters()).is_empty());
}

#[test]
fn cluster_list_follows_a_rebind() {
    let mut m = manager();
    m.bind("main", "alpha").expect("bind");
    m.bind("main", "gamma").expect("rebind");
    assert_eq!(
        m.visible_clusters("main", &all_clusters()),
        vec!["gamma".to_owned()]
    );
}
