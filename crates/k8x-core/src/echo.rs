//! Bounded, escaped echo of a caller's own IPC argument (CS-H1 item 4, Zone B).
//!
//! IPC error messages may repeat what the caller sent (e.g. the `clusterId`
//! of "cluster `<id>` is not connected") so the user sees WHICH value was
//! wrong — but never verbatim: the value is untrusted input and may carry
//! ANSI/bidi/control characters or be arbitrarily long.
//!
//! Contract (openspec/changes/cs-h1-response-hardening/design.md §4 — frozen;
//! tests `crates/k8x-core/tests/echo.rs`):
//! - [`escaped_preview`]: the first [`MAX_ECHO_CHARS`] chars of `s`, each
//!   through `char::escape_default` (so `\u{1b}` → `\u{1b}` as 6 visible
//!   ASCII chars, `'` → `\'`, `é` → `\u{e9}`); plain `[A-Za-z0-9._-]` text is
//!   unchanged. Same rule as the CS-08a `inspect.rs::preview` / CS-17
//!   `metrics.rs::echo` helpers it replaces.
//! - [`not_connected_message`]: ``cluster `<escaped_preview(id)>` is not connected``.
//! - [`cancelled_connect_message`]: the `cluster_connect` cancelled message —
//!   ``connect to `<escaped_preview(context)>` was cancelled`` (or "the
//!   current context" when `None`) (CS-H1c L2).

/// Chars of a caller value echoed into an error message.
pub const MAX_ECHO_CHARS: usize = 64;

/// Escaped, length-capped preview of a caller value (module contract).
#[must_use]
pub fn escaped_preview(s: &str) -> String {
    s.chars()
        .take(MAX_ECHO_CHARS)
        .flat_map(char::escape_default)
        .collect()
}

/// `NotFound` message for an unknown / disconnected cluster id (module contract).
#[must_use]
pub fn not_connected_message(cluster_id: &str) -> String {
    format!("cluster `{}` is not connected", escaped_preview(cluster_id))
}

/// `Cancelled` message of `cluster_connect` (CS-H1c L2 —
/// openspec/changes/cs-h1c-error-body-cap/design.md §6, frozen):
/// `None` ⇒ ``connect to the current context was cancelled``;
/// `Some(c)` ⇒ ``connect to `<escaped_preview(c)>` was cancelled``.
/// Plain context names (`eks-prod`, `arn:aws:eks:…/x`, `user@kind`) are
/// echoed unchanged — UI fixtures depend on the exact text.
#[must_use]
pub fn cancelled_connect_message(context: Option<&str>) -> String {
    context.map_or_else(
        || "connect to the current context was cancelled".to_owned(),
        |c| format!("connect to `{}` was cancelled", escaped_preview(c)),
    )
}
