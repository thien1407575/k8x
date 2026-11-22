//! CS-H4 H4-3: behavioural tests of `HelmSession::epoch` / `revoke`.

use std::sync::Arc;

use k8x_helm::{HelmOwner, HelmSession, HelmSlots, ReleaseRef, RevisionRow};

fn owner(window: &str, cluster: &str) -> HelmOwner {
    HelmOwner {
        window_label: window.to_owned(),
        cluster_id: cluster.to_owned(),
    }
}

fn release() -> ReleaseRef {
    ReleaseRef {
        namespace: "default".to_owned(),
        name: "web".to_owned(),
    }
}

fn issue_uninstall(session: &HelmSession, o: &HelmOwner, conn: u64) -> String {
    session
        .prepare_uninstall(o, conn, &release(), "")
        .map(|p| p.confirm_id)
        .unwrap_or_default()
}

#[test]
fn an_unseen_window_has_epoch_zero() {
    assert_eq!(HelmSession::new().epoch("main"), 0);
}

#[test]
fn close_window_bumps_only_that_windows_epoch() {
    let s = HelmSession::new();
    s.close_window("a");
    s.close_window("a");
    s.close_window("b");
    assert_eq!(s.epoch("a"), 2);
    assert_eq!(s.epoch("b"), 1);
    assert_eq!(s.epoch("c"), 0);
}

#[test]
fn close_window_bumps_even_when_it_drops_nothing() {
    let s = HelmSession::new();
    assert_eq!(s.close_window("a"), 0);
    assert_eq!(s.epoch("a"), 1);
}

#[test]
fn close_cluster_does_not_bump_epochs() {
    let s = HelmSession::new();
    s.close_cluster("c1");
    assert_eq!(s.epoch("a"), 0);
}

#[test]
fn revoke_removes_only_the_owned_ticket() {
    let s = HelmSession::new();
    let o = owner("a", "c1");
    let keep = issue_uninstall(&s, &o, 7);
    let dropped = issue_uninstall(&s, &o, 7);
    assert_eq!(s.len(), 2);
    assert!(s.revoke(&o, 7, &dropped));
    assert_eq!(s.len(), 1);
    let slots = Arc::new(HelmSlots::new());
    assert!(s.consume(&o, 7, &keep, Some("web"), &slots).is_ok());
    assert!(s.consume(&o, 7, &dropped, Some("web"), &slots).is_err());
}

#[test]
fn revoke_refuses_another_window_cluster_or_connection() {
    let s = HelmSession::new();
    let o = owner("a", "c1");
    let id = issue_uninstall(&s, &o, 7);
    assert!(!s.revoke(&owner("b", "c1"), 7, &id));
    assert!(!s.revoke(&owner("a", "c2"), 7, &id));
    assert!(!s.revoke(&o, 8, &id));
    assert_eq!(s.len(), 1);
}

#[test]
fn revoke_of_an_unknown_id_is_false_and_twice_is_false() {
    let s = HelmSession::new();
    let o = owner("a", "c1");
    assert!(!s.revoke(&o, 7, "h-999"));
    let id = issue_uninstall(&s, &o, 7);
    assert!(s.revoke(&o, 7, &id));
    assert!(!s.revoke(&o, 7, &id));
}

#[test]
fn a_rollback_ticket_can_be_revoked_too() {
    let s = HelmSession::new();
    let o = owner("a", "c1");
    let row = RevisionRow {
        revision: 2,
        updated: String::new(),
        status: "deployed".to_owned(),
        chart: "web-1".to_owned(),
        app_version: String::new(),
        description: String::new(),
    };
    let id = s
        .prepare_rollback(&o, 1, &release(), 2, &[row], "")
        .map(|p| p.confirm_id)
        .unwrap_or_default();
    assert!(s.revoke(&o, 1, &id));
    assert!(s.is_empty());
}
