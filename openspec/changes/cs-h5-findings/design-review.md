# cs-h5-findings — G1 design review

VERDICT: APPROVED
Reviewed-Commit: 26eea77 (feature.md Opus-written; planner spec 1be63ad + reds e205249/4b25d57; Opus self-approval per DECISIONS #52, 2026-11-22, headless ops tick)
Security-Design-Review: not required at G1 (no Zone A file; all touched files are Zone B and get `security-reviewer` at G2 on the whole-change diff)

Opus spot-checked the anchors on `ai/cc/cs-h5-findings`: `window.rs:132` (`release_window` Destroyed branch next to `layout::forget_window`),
`session.rs:237` (`Store` with `epochs`, `or_insert(0)` at `close_window`), the frozen `forget_window` stub and working `tracked_windows`.
The amendments below are BINDING and override `design.md` / `tasks.md` where they conflict.

## Answers to the planner's open questions

- **OQ-1 (H5-3): comment fix only.** Accepted as recommended. In-place replacement of the helm binary is a local-attacker threat already outside the model (same class as PATH poisoning).
- **OQ-2 (H5-2): reuse `HELM_KUBECONFIG_RELATIVE_HINT`.** Accepted. No new string, no wire/specta change.
- **OQ-3 (H5-1): store-wide `floor`.** Accepted. The one-time fail-closed "window reloaded — review again" in another never-reloaded window is acceptable (user retries; never fail-open).
- **OQ-4 (H5-1): keep the non-aliasing test pair.** The fix must not depend on the "label never reused" documentation; keep the tests.

## Binding amendments

- **G1-A1** `floor` lives in the existing `Store` under the same mutex; `forget_window` = drop tickets + remove entry + raise floor in ONE critical section. Use `saturating_add`, no `unwrap`/`expect`.
- **G1-A2** `close_window` must bump from `or_insert(floor)` (not `or_insert(0)`), still in the same critical section that drops tickets (H4-3 guard stays green).
- **G1-A3** The `k8x-app` glue fn is called ONLY from `window::release_window`'s `Destroyed` branch. No change to `lifecycle.rs`, `lib.rs` or the `on_window_closed` order.
- **G1-A4** H5-2: classify with `std::env::split_paths` (platform separator); never log the `KUBECONFIG` value. Absent / empty keep today's behaviour.
- **G1-A5** `just gen-types` must show no diff; any needed pin/READ-ONLY test change = BLOCKED, never self-ack.

## Security note (Zone B, design level)

H5-1 only removes state; the risk (losing H4-3's revoke by epoch aliasing after removal) is closed by the floor and pinned by tests.
H5-2 closes a fail-open path (separator-only `KUBECONFIG` falling through to helm's own resolution). H5-3/H5-4 are comments. No new dependency, `unsafe` or logging.
