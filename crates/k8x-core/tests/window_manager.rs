//! CS-23 slice 23-1 acceptance tests — window registry + cluster binding
//! (openspec/changes/cs-23-window-per-cluster/design.md §23-1 — frozen,
//! READ-ONLY for the implementer).

use k8x_core::window::{BindOutcome, MAX_BOUND_CLUSTER_ID_CHARS, Released, is_valid_window_label};
use k8x_core::{WindowError, WindowManager};

fn mgr_with_main() -> WindowManager {
    let mut m = WindowManager::new(4);
    m.register_main().expect("main registers on a fresh manager");
    m
}

// ---- labels ---------------------------------------------------------------

#[test]
fn only_main_and_canonical_cw_labels_are_valid() {
    for ok in ["main", "cw-1", "cw-2", "cw-42", "cw-999999999"] {
        assert!(is_valid_window_label(ok), "{ok} must be valid");
    }
    for bad in [
        "",
        "cw-",
        "cw-0",
        "cw-01",
        "cw-1x",
        "cw--1",
        "cw-+1",
        "CW-1",
        "Main",
        "main2",
        " main",
        "main ",
        "cw-1 ",
        "cw-1234567890",
        "cw-\u{661}",
        "../main",
        "cw-1/../main",
        "cw_1",
        "cw-1\n",
    ] {
        assert!(!is_valid_window_label(bad), "{bad:?} must be rejected");
    }
}

#[test]
fn register_main_is_once_and_makes_main_known() {
    let mut m = WindowManager::new(4);
    assert!(m.is_empty());
    assert!(!m.is_registered("main"));
    m.register_main().expect("first register");
    assert!(m.is_registered("main"));
    assert_eq!(m.len(), 1);
    assert_eq!(m.register_main(), Err(WindowError::AlreadyRegistered));
    assert_eq!(m.len(), 1);
}

#[test]
fn allocate_is_monotonic_and_labels_are_never_reused() {
    let mut m = mgr_with_main();
    let a = m.allocate().expect("cw-1");
    let b = m.allocate().expect("cw-2");
    assert_eq!((a.as_str(), b.as_str()), ("cw-1", "cw-2"));
    assert!(is_valid_window_label(&a) && is_valid_window_label(&b));
    m.remove_window(&a);
    m.remove_window(&b);
    let c = m.allocate().expect("next after removals");
    assert_eq!(
        c, "cw-3",
        "a late event for a dead window must never hit a new one"
    );
    assert!(!m.is_registered("cw-1"));
}

#[test]
fn cap_counts_registered_windows_and_a_failed_allocate_consumes_no_label() {
    let mut m = WindowManager::new(2);
    m.register_main().expect("main");
    let a = m.allocate().expect("second window");
    assert_eq!(a, "cw-1");
    assert_eq!(m.allocate(), Err(WindowError::TooManyWindows));
    assert_eq!(m.len(), 2);
    m.remove_window(&a);
    assert_eq!(
        m.allocate().as_deref(),
        Ok("cw-2"),
        "slot freed; the failed attempt kept the counter"
    );
}

// ---- binding --------------------------------------------------------------

#[test]
fn unknown_window_cannot_bind_unbind_or_resolve() {
    let mut m = mgr_with_main();
    assert_eq!(m.bind("cw-9", "kind-a"), Err(WindowError::UnknownWindow));
    assert_eq!(m.unbind("cw-9"), Err(WindowError::UnknownWindow));
    assert_eq!(m.resolve("cw-9", "kind-a"), Err(WindowError::UnknownWindow));
    assert_eq!(m.cluster_of("cw-9"), None);
}

#[test]
fn bind_rejects_invalid_cluster_ids() {
    let mut m = mgr_with_main();
    let too_long = "a".repeat(MAX_BOUND_CLUSTER_ID_CHARS + 1);
    for bad in ["", too_long.as_str(), "kind\u{0}a", "kind\na", "kind\u{7f}a"] {
        assert_eq!(m.bind("main", bad), Err(WindowError::InvalidCluster), "{bad:?}");
    }
    let max_ok = "a".repeat(MAX_BOUND_CLUSTER_ID_CHARS);
    assert!(m.bind("main", &max_ok).is_ok());
    assert_eq!(m.cluster_of("main"), Some(max_ok.as_str()));
}

#[test]
fn first_bind_and_resolve_round_trip() {
    let mut m = mgr_with_main();
    assert_eq!(m.resolve("main", "kind-a"), Err(WindowError::NotBound));
    let out = m.bind("main", "kind-a").expect("bind");
    assert_eq!(
        out,
        BindOutcome {
            previous: None,
            previous_orphaned: false
        }
    );
    assert_eq!(m.cluster_of("main"), Some("kind-a"));
    assert_eq!(m.resolve("main", "kind-a"), Ok("kind-a"));
}

#[test]
fn resolve_rejects_a_claim_for_another_cluster_f1() {
    let mut m = mgr_with_main();
    let b = m.allocate().expect("cw-1");
    m.bind("main", "prod-secret-cluster").expect("bind A");
    m.bind(&b, "staging").expect("bind B");
    // window B asking for A's cluster (what a forged/stale clusterId does):
    assert_eq!(
        m.resolve(&b, "prod-secret-cluster"),
        Err(WindowError::ClusterMismatch)
    );
    assert_eq!(m.resolve("main", "staging"), Err(WindowError::ClusterMismatch));
    assert_eq!(m.resolve(&b, "staging"), Ok("staging"));
    // an empty claim is a mismatch, never "use my binding"
    assert_eq!(m.resolve(&b, ""), Err(WindowError::ClusterMismatch));
}

#[test]
fn window_errors_never_echo_cluster_ids_or_labels() {
    let mut m = mgr_with_main();
    m.bind("main", "prod-secret-cluster").expect("bind");
    assert_eq!(
        m.resolve("main", "other-secret-cluster"),
        Err(WindowError::ClusterMismatch),
        "must be the specific variant, not any error"
    );
    assert_eq!(
        m.resolve("cw-77", "other-secret-cluster"),
        Err(WindowError::UnknownWindow)
    );
    assert_eq!(m.bind("main", ""), Err(WindowError::InvalidCluster));
    for e in [
        WindowError::ClusterMismatch,
        WindowError::UnknownWindow,
        WindowError::InvalidCluster,
        WindowError::NotBound,
    ] {
        let text = format!("{e} | {e:?}");
        assert!(
            !text.contains("secret") && !text.contains("cw-77"),
            "leaked: {text}"
        );
    }
}

#[test]
fn two_windows_may_share_one_cluster() {
    let mut m = mgr_with_main();
    let b = m.allocate().expect("cw-1");
    m.bind("main", "kind-a").expect("A");
    m.bind(&b, "kind-a").expect("B");
    assert_eq!(m.resolve("main", "kind-a"), Ok("kind-a"));
    assert_eq!(m.resolve(&b, "kind-a"), Ok("kind-a"));
    assert_eq!(m.windows_bound_to("kind-a"), vec!["main".to_owned(), b.clone()]);
    assert_eq!(m.window_for_cluster("kind-a").as_deref(), Some("main"));
    assert!(m.windows_bound_to("kind-z").is_empty());
    assert_eq!(m.window_for_cluster("kind-z"), None);
}

#[test]
fn rebind_same_cluster_is_idempotent_and_never_orphans() {
    let mut m = mgr_with_main();
    m.bind("main", "kind-a").expect("first");
    let out = m.bind("main", "kind-a").expect("again");
    assert_eq!(
        out,
        BindOutcome {
            previous: None,
            previous_orphaned: false
        }
    );
    assert_eq!(m.windows_bound_to("kind-a"), vec!["main".to_owned()]);
}

#[test]
fn rebind_to_another_cluster_reports_previous_and_orphan_state() {
    let mut m = mgr_with_main();
    let b = m.allocate().expect("cw-1");
    m.bind("main", "kind-a").expect("A");
    // sole window on kind-a moves away => kind-a is orphaned
    let out = m.bind("main", "kind-b").expect("A -> kind-b");
    assert_eq!(
        out,
        BindOutcome {
            previous: Some("kind-a".to_owned()),
            previous_orphaned: true
        }
    );
    assert_eq!(m.cluster_of("main"), Some("kind-b"));
    assert_eq!(
        m.resolve("main", "kind-a"),
        Err(WindowError::ClusterMismatch),
        "atomic: the old claim is dead"
    );
    // kind-b is now shared; B moving away must NOT orphan it
    m.bind(&b, "kind-b").expect("B");
    let out = m.bind(&b, "kind-c").expect("B -> kind-c");
    assert_eq!(
        out,
        BindOutcome {
            previous: Some("kind-b".to_owned()),
            previous_orphaned: false
        }
    );
    assert_eq!(m.windows_bound_to("kind-b"), vec!["main".to_owned()]);
}

#[test]
fn unbind_keeps_the_window_registered_and_is_idempotent() {
    let mut m = mgr_with_main();
    m.bind("main", "kind-a").expect("bind");
    let r = m.unbind("main").expect("unbind");
    assert_eq!(
        r,
        Released {
            cluster: Some("kind-a".to_owned()),
            cluster_orphaned: true
        }
    );
    assert!(m.is_registered("main"));
    assert_eq!(m.cluster_of("main"), None);
    assert_eq!(m.resolve("main", "kind-a"), Err(WindowError::NotBound));
    let again = m.unbind("main").expect("idempotent");
    assert_eq!(again, Released::default());
}

#[test]
fn unbind_of_one_sharer_does_not_orphan_the_cluster() {
    let mut m = mgr_with_main();
    let b = m.allocate().expect("cw-1");
    m.bind("main", "kind-a").expect("A");
    m.bind(&b, "kind-a").expect("B");
    let r = m.unbind(&b).expect("unbind B");
    assert_eq!(
        r,
        Released {
            cluster: Some("kind-a".to_owned()),
            cluster_orphaned: false
        }
    );
    assert_eq!(
        m.resolve("main", "kind-a"),
        Ok("kind-a"),
        "A's binding is untouched"
    );
}

#[test]
fn remove_window_releases_the_binding_and_only_the_last_one_orphans() {
    let mut m = mgr_with_main();
    let b = m.allocate().expect("cw-1");
    m.bind("main", "kind-a").expect("A");
    m.bind(&b, "kind-a").expect("B");

    let r = m.remove_window("main");
    assert_eq!(
        r,
        Released {
            cluster: Some("kind-a".to_owned()),
            cluster_orphaned: false
        }
    );
    assert!(!m.is_registered("main"));
    assert_eq!(m.resolve("main", "kind-a"), Err(WindowError::UnknownWindow));
    assert_eq!(m.window_for_cluster("kind-a").as_deref(), Some(b.as_str()));

    let r = m.remove_window(&b);
    assert_eq!(
        r,
        Released {
            cluster: Some("kind-a".to_owned()),
            cluster_orphaned: true
        }
    );
    assert_eq!(m.window_for_cluster("kind-a"), None);
    assert!(m.is_empty());
}

#[test]
fn remove_window_is_idempotent_and_ignores_unknown_labels() {
    let mut m = mgr_with_main();
    assert_eq!(m.remove_window("cw-5"), Released::default());
    assert_eq!(m.remove_window("../main"), Released::default());
    assert!(m.is_registered("main"));
    m.remove_window("main");
    assert_eq!(m.remove_window("main"), Released::default());
}

#[test]
fn a_removed_main_can_be_registered_again_but_cw_labels_stay_monotonic() {
    let mut m = mgr_with_main();
    let a = m.allocate().expect("cw-1");
    m.remove_window("main");
    m.remove_window(&a);
    m.register_main()
        .expect("main may come back (single-window restart)");
    assert_eq!(m.allocate().as_deref(), Ok("cw-2"));
}
