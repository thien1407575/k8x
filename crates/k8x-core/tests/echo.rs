//! CS-H1 item 4 acceptance tests — bounded, escaped echo of caller input
//! (openspec/changes/cs-h1-response-hardening/design.md §4; module contract in
//! `crates/k8x-core/src/echo.rs`). `k8x-app` has no test target, so the
//! helpers its `connected()` / not-connected paths use are tested here.

use k8x_core::echo::{MAX_ECHO_CHARS, escaped_preview, not_connected_message};

#[test]
fn plain_ids_are_echoed_unchanged() {
    assert_eq!(MAX_ECHO_CHARS, 64);
    for id in ["prod-eu-west", "kind-k8x-test", "arn.aws_eks.1", ""] {
        assert_eq!(escaped_preview(id), id);
    }
    assert_eq!(
        not_connected_message("prod-eu-west"),
        "cluster `prod-eu-west` is not connected",
        "UI fixtures depend on this exact text for plain ids"
    );
}

#[test]
fn control_bidi_and_non_ascii_chars_are_escaped() {
    assert_eq!(escaped_preview("\u{1b}[2Jx"), "\\u{1b}[2Jx");
    assert_eq!(escaped_preview("a\u{202E}b"), "a\\u{202e}b");
    assert_eq!(escaped_preview("zero\u{200B}width"), "zero\\u{200b}width");
    assert_eq!(escaped_preview("é"), "\\u{e9}");
    assert_eq!(escaped_preview("a\nb\tc"), "a\\nb\\tc");
    assert_eq!(escaped_preview("q'\"\\"), "q\\'\\\"\\\\");
}

#[test]
fn the_cap_counts_input_chars_before_escaping() {
    assert_eq!(escaped_preview(&"a".repeat(300)), "a".repeat(MAX_ECHO_CHARS));
    assert_eq!(
        escaped_preview(&"\u{1b}".repeat(300)),
        "\\u{1b}".repeat(MAX_ECHO_CHARS)
    );
}

#[test]
fn not_connected_message_never_carries_raw_input() {
    let hostile = format!("\u{1b}]8;;http://evil\u{7}\u{202E}{}", "x".repeat(10_000));
    let msg = not_connected_message(&hostile);
    assert!(
        msg.starts_with("cluster `") && msg.ends_with("` is not connected"),
        "{msg}"
    );
    assert!(
        !msg.chars().any(|c| c.is_control() || c == '\u{202E}'),
        "raw control/bidi char echoed ({} bytes)",
        msg.len()
    );
    assert!(msg.len() < 64 * 10 + 64, "bounded: {} bytes", msg.len());
}
