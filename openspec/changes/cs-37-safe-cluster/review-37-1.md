# Security review — 37-1 (k8x-config safe cluster core, Zone A)

Author: Claude Opus. Reviewer: `security-reviewer` on Fable 5.2 (DECISIONS #41).

## Round 1 — 8f3a59b: CHANGES_REQUESTED

- F1 (Medium): `write_root_key` could write a file larger than `SETTINGS_MAX_BYTES`; later loads turn Invalid and an `apply` backup drops every override.
- F2 (Low): duplicate names inside `safeCluster.overrides` (also escaped, e.g. `a`) resolved last-wins.
- F3: setters must document that the caller holds the settings write lock.
- F4 (optional): reject line separators and bidi controls in context names.
- F5: missing unit tests (duplicate root key, newer version, BOM/comments, oversized file, F1/F2/F4).

## Round 2 — cd32602: APPROVED

- F1: `settings.rs` refuses with `NotWritable` before `write_atomic` when the text exceeds the cap (same threshold as the loader).
- F2: `overrides_have_duplicate` (AST, decoded names, fail closed on parse error) inside `config_from_root`, so it also runs in the post-splice verify.
- F3: doc lines on both setters.
- F4: `is_spoofing_char` rejects U+200E/200F, U+2028-202E, U+2066-2069.
- F5: 7 unit tests in `safe_cluster.rs` `#[cfg(test)]`. The loader strips a UTF-8 BOM and every settings writer saves without it (pre-existing); the test asserts the comments survive.

Tests: `cargo nextest run -p k8x-config` 146 passed, 3 failed (`tests/safe_cluster_guard.rs`, red until 37-2). Clippy `-D warnings` clean.

Non-blocking notes:
- Info: `is_spoofing_char` does not cover U+061C or zero-width U+200B-200D/U+FEFF; low risk (names come from the user's own kubeconfig). Follow-up candidate.
- Carry to the 37-2 review: during `write_atomic(backup = true)` (the `apply` path) a reader can see a transient `Empty` file, which yields defaults (overrides lost for that moment). The 37-2 app lock must also cover `load_safe_cluster` on the reader side, or handle a transient `Empty`.

VERDICT: APPROVED
Reviewed-Commit: cd32602
