//! CS-H1c L2 acceptance tests — the `cluster_connect` "cancelled" message
//! echoes the context name escaped + capped
//! (openspec/changes/cs-h1c-error-body-cap/design.md §6). `k8x-app` has no
//! test target, so the helper `commands.rs` uses is tested here.

use k8x_core::echo::{MAX_ECHO_CHARS, cancelled_connect_message};

#[test]
fn regression_plain_context_names_are_echoed_unchanged() {
    assert_eq!(
        cancelled_connect_message(Some("eks-prod")),
        "connect to `eks-prod` was cancelled",
        "UI fixtures depend on this exact text"
    );
    assert_eq!(
        cancelled_connect_message(Some("arn:aws:eks:eu-west-1:123456789012:cluster/prod")),
        "connect to `arn:aws:eks:eu-west-1:123456789012:cluster/prod` was cancelled"
    );
    assert_eq!(
        cancelled_connect_message(None),
        "connect to the current context was cancelled"
    );
}

#[test]
fn hostile_context_names_are_escaped_and_capped() {
    let msg = cancelled_connect_message(Some("prod\u{1b}[2J\u{202E}x"));
    assert_eq!(msg, "connect to `prod\\u{1b}[2J\\u{202e}x` was cancelled");

    let msg = cancelled_connect_message(Some(&"c".repeat(1000)));
    assert_eq!(
        msg,
        format!("connect to `{}` was cancelled", "c".repeat(MAX_ECHO_CHARS))
    );
}
