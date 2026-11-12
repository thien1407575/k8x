//! CS-15 acceptance tests — `CreditWindow` (credit/backpressure bookkeeping
//! for Channel streams; openspec/changes/cs-15-logs-viewer/design.md §Credit).

use k8x_core::CreditWindow;

#[test]
fn fresh_window_can_send_and_has_nothing_outstanding() {
    let w = CreditWindow::new(1024);
    assert_eq!(w.window(), 1024);
    assert_eq!(w.outstanding(), 0);
    assert!(w.can_send());
}

#[test]
fn zero_window_is_clamped_to_one_byte() {
    let mut w = CreditWindow::new(0);
    assert_eq!(w.window(), 1, "a zero window would deadlock the stream");
    assert!(w.can_send());
    w.record_sent(1);
    assert!(!w.can_send());
}

#[test]
fn sending_up_to_the_window_blocks_until_acked() {
    let mut w = CreditWindow::new(100);
    w.record_sent(60);
    assert!(w.can_send(), "60 < 100");
    w.record_sent(60); // one batch may overshoot (check happens before send)
    assert_eq!(w.outstanding(), 120);
    assert!(!w.can_send(), "120 ≥ 100 → stall");
    assert_eq!(w.ack(30), 30);
    assert_eq!(w.outstanding(), 90);
    assert!(w.can_send(), "90 < 100 → resume");
}

#[test]
fn over_ack_is_clamped_to_outstanding() {
    // Untrusted webview input: acking more than was sent must not create
    // credit beyond the window.
    let mut w = CreditWindow::new(100);
    w.record_sent(40);
    assert_eq!(w.ack(1_000_000), 40, "applies at most outstanding");
    assert_eq!(w.outstanding(), 0);
    w.record_sent(100);
    assert!(!w.can_send(), "no banked credit from the over-ack");
}

#[test]
fn ack_with_nothing_outstanding_is_a_no_op() {
    let mut w = CreditWindow::new(10);
    assert_eq!(w.ack(5), 0);
    assert_eq!(w.outstanding(), 0);
    assert!(w.can_send());
}

#[test]
fn counters_saturate_instead_of_overflowing() {
    let mut w = CreditWindow::new(u64::MAX);
    w.record_sent(u64::MAX);
    w.record_sent(u64::MAX);
    assert_eq!(w.outstanding(), u64::MAX);
    assert!(!w.can_send());
    assert_eq!(w.ack(u64::MAX), u64::MAX);
    assert_eq!(w.outstanding(), 0);
}
