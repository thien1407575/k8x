//! CS-23 slice 23-2c acceptance tests (review-23-2b MEDIUM-1 + LOW-2, ruling
//! OQ-2b-13). Planner-owned: READ-ONLY for the implementer. Pure
//! `k8x_core::window` logic (k8x-app has no test targets).

use k8x_core::WindowManager;
use k8x_core::window::CloseKind;

fn manager() -> WindowManager {
    let mut m = WindowManager::new(8);
    m.register_main().expect("main");
    m
}

// ---- MEDIUM-1: is_bound_to ------------------------------------------------------

#[test]
fn bound_window_is_bound_to_its_cluster() {
    let mut m = manager();
    m.bind("main", "x").expect("bind");
    assert!(m.is_bound_to("main", "x"));
}

#[test]
fn window_is_not_bound_to_another_cluster() {
    let mut m = manager();
    m.bind("main", "x").expect("bind");
    assert!(!m.is_bound_to("main", "y"));
}

#[test]
fn unbound_or_unknown_window_is_bound_to_nothing() {
    let m = manager();
    assert!(!m.is_bound_to("main", "x"), "registered but unbound");
    assert!(!m.is_bound_to("cw-9", "x"), "unknown window");
}

#[test]
fn rebind_moves_the_binding() {
    let mut m = manager();
    m.bind("main", "x").expect("bind x");
    let _ = m.bind("main", "y").expect("bind y");
    assert!(!m.is_bound_to("main", "x"), "old cluster no longer bound");
    assert!(m.is_bound_to("main", "y"));
}

#[test]
fn disconnect_reload_and_destroy_clear_the_binding() {
    let mut m = manager();
    m.allocate().expect("cw-1");
    m.allocate().expect("cw-2");
    for w in ["main", "cw-1", "cw-2"] {
        m.bind(w, "x").expect("bind");
    }
    m.release_for_disconnect("main", "x").expect("disconnect");
    m.release_for_close("cw-1", CloseKind::Reload);
    m.release_for_close("cw-2", CloseKind::Destroyed);
    for w in ["main", "cw-1", "cw-2"] {
        assert!(!m.is_bound_to(w, "x"), "{w} must not stay bound to x");
    }
}

#[test]
fn a_shared_binding_is_per_window() {
    let mut m = manager();
    m.allocate().expect("cw-1");
    m.bind("main", "x").expect("bind");
    m.bind("cw-1", "x").expect("bind");
    m.release_for_disconnect("main", "x").expect("disconnect main");
    assert!(!m.is_bound_to("main", "x"));
    assert!(m.is_bound_to("cw-1", "x"), "the other window keeps its binding");
}

// ---- LOW-2: first page load must not unbind ---------------------------------------

#[test]
fn first_page_load_is_not_a_reload_and_keeps_a_prebound_binding() {
    let mut m = manager();
    let label = m.allocate().expect("cw-1");
    m.bind(&label, "x").expect("pre-bind before the page loads");
    assert!(!m.page_load_started(&label), "first load is not a reload");
    assert!(m.is_bound_to(&label, "x"), "binding survives the first load");
    assert_eq!(m.cluster_of(&label), Some("x"));
}

#[test]
fn second_page_load_is_a_reload() {
    let mut m = manager();
    assert!(!m.page_load_started("main"));
    assert!(m.page_load_started("main"), "second Started = reload");
    assert!(m.page_load_started("main"), "and every later one");
}

#[test]
fn reload_after_first_load_still_unbinds_via_release_for_close() {
    let mut m = manager();
    m.bind("main", "x").expect("bind");
    assert!(!m.page_load_started("main"));
    assert!(m.page_load_started("main"));
    let released = m.release_for_close("main", CloseKind::Reload);
    assert_eq!(released.orphaned_cluster(), Some("x"));
    assert!(!m.is_bound_to("main", "x"));
    assert!(m.is_registered("main"), "reload keeps the registration");
}

#[test]
fn page_load_tracking_is_per_window() {
    let mut m = manager();
    let label = m.allocate().expect("cw-1");
    assert!(!m.page_load_started("main"));
    assert!(
        !m.page_load_started(&label),
        "cw-1's first load is independent of main"
    );
    assert!(m.page_load_started("main"));
}

#[test]
fn unknown_label_page_load_fails_closed_as_reload() {
    let mut m = manager();
    assert!(
        m.page_load_started("cw-9"),
        "unknown label: run the (no-op) teardown"
    );
}
