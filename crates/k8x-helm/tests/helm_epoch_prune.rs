//! CS-H5 H5-1 (G2 LOW-1) acceptance tests — `HelmSession::forget_window` frees
//! the per-window epoch entry (planner, READ-ONLY for implementers).
//! [red until `forget_window` is implemented; the stub compiles and does nothing.]
//!
//! Contract (design.md H5-1):
//!   `pub fn forget_window(&self, window_label: &str) -> usize` — for a DESTROYED
//!   window (label never reused): drops its tickets (returns the count), frees its
//!   epoch entry, and keeps change-detection: `epoch(label)` after the call differs
//!   from any value a caller read before it. `close_window` (reload) is unchanged.
//!   `pub fn tracked_windows(&self) -> usize` counts stored epoch entries.

use std::sync::Arc;

use k8x_helm::{HelmOwner, HelmSession, HelmSlots, ReleaseRef};

fn owner(window: &str) -> HelmOwner {
    HelmOwner {
        window_label: window.to_owned(),
        cluster_id: "c1".to_owned(),
    }
}

fn release() -> ReleaseRef {
    ReleaseRef {
        namespace: "default".to_owned(),
        name: "web".to_owned(),
    }
}

fn issue(session: &HelmSession, window: &str) -> String {
    session
        .prepare_uninstall(&owner(window), 1, &release(), "")
        .map(|p| p.confirm_id)
        .unwrap_or_default()
}

#[test]
fn close_window_still_keeps_one_entry_per_reloaded_window() {
    // Characterization (reload path unchanged): the entry is what H4-3 needs.
    let s = HelmSession::new();
    s.close_window("a");
    s.close_window("a");
    s.close_window("b");
    assert_eq!(s.tracked_windows(), 2);
    assert_eq!(s.epoch("a"), 2);
}

#[test]
fn forget_window_frees_the_epoch_entry() {
    let s = HelmSession::new();
    s.close_window("a");
    s.close_window("b");
    assert_eq!(s.tracked_windows(), 2);
    s.forget_window("a");
    assert_eq!(s.tracked_windows(), 1, "only the forgotten window's entry goes");
    s.forget_window("b");
    assert_eq!(s.tracked_windows(), 0);
}

#[test]
fn many_destroyed_windows_leave_no_entries_behind() {
    let s = HelmSession::new();
    for i in 0..1000 {
        let label = format!("win-{i}");
        s.close_window(&label); // the first close of a destroyed window
        s.forget_window(&label);
    }
    assert_eq!(
        s.tracked_windows(),
        0,
        "epochs must not grow per destroyed window"
    );
}

#[test]
fn forgetting_a_window_that_was_never_closed_is_harmless() {
    let s = HelmSession::new();
    assert_eq!(s.forget_window("ghost"), 0);
    assert_eq!(s.tracked_windows(), 0);
}

#[test]
fn forget_window_drops_only_that_windows_tickets_and_counts_them() {
    let s = HelmSession::new();
    let mine = issue(&s, "a");
    issue(&s, "a");
    let other = issue(&s, "b");
    assert_eq!(s.forget_window("a"), 2);
    assert_eq!(s.len(), 1);
    let slots = Arc::new(HelmSlots::new());
    assert!(
        s.consume(&owner("a"), 1, &mine, Some("web"), &slots).is_err(),
        "the destroyed window's ticket is gone"
    );
    assert!(
        s.consume(&owner("b"), 1, &other, Some("web"), &slots).is_ok(),
        "another window's ticket is untouched"
    );
}

#[test]
fn an_epoch_read_before_forget_window_never_equals_the_one_read_after() {
    // The H4-3 compare (`epoch(label) != epoch0`) must still fire for a
    // prepare that was in flight when the window was destroyed.
    let never_closed = HelmSession::new();
    let before = never_closed.epoch("a");
    never_closed.forget_window("a");
    assert_ne!(never_closed.epoch("a"), before);

    let reloaded = HelmSession::new();
    reloaded.close_window("a");
    let before = reloaded.epoch("a");
    reloaded.forget_window("a");
    assert_ne!(reloaded.epoch("a"), before);
}

#[test]
fn a_late_prepare_after_forget_is_detected_and_revocable() {
    let s = HelmSession::new();
    let o = owner("a");
    let epoch0 = s.epoch("a");
    s.forget_window("a"); // destroy while the reads run
    let late = issue(&s, "a"); // the prepare then lands
    assert_ne!(s.epoch("a"), epoch0, "H4-3 compare must see the destroy");
    assert!(s.revoke(&o, 1, &late));
    assert!(s.is_empty());
}

#[test]
fn forget_window_never_moves_the_epoch_of_a_window_with_an_entry() {
    let s = HelmSession::new();
    s.close_window("b");
    s.close_window("b");
    let before = s.epoch("b");
    s.forget_window("a");
    assert_eq!(s.epoch("b"), before, "a reload's snapshot elsewhere stays valid");
}

#[test]
fn epochs_are_monotonic_across_forget_and_a_later_close() {
    let s = HelmSession::new();
    s.close_window("a");
    s.forget_window("a");
    let after_forget = s.epoch("a");
    s.close_window("a");
    assert!(s.epoch("a") > after_forget);
}
