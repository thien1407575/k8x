# cs-06-live-table — Design review (Claude, 2026-11-12)

Reviewed: `feature.md` + `ui-ux.md` (commit `48f5878`), against `proposal.md`/`design.md`/`tasks.md` (frozen, commits `a889ae6` + `5f8fdcd`), the committed acceptance tests, `docs/vi/design/ui-shell.md` v1.0 and `ipc-contract.md` v1.0 + §12.
Reviewer: Claude (architect), per DECISIONS #28.

## Assessment

- All 102 committed tests map to B-items (feature §3.1); B-items without tests (B31–B34, B37, poll removal, B91) map to EVD-cs-06-1/3/4/5 with concrete capture steps (§4.4/§4.5). No contradiction with frozen interfaces or tests.
- Security posture is right: double validation (boundary + `watch_pod_table`), bounded resources (gate 2000, hard cap 50 000, mpsc 256, ≤500 deltas/50 ms, 8 subs/cluster), safe DTO only (marker test), static selector hint (no body/selector echo), ReDoS guard with fail-closed apply, filter text never executed, no Zone A change.
- State matrix (feature §5, ui-ux §4) covers syncing/live/empty/reconnecting/tooLarge (gate + hard cap)/failed (selector vs other)/stopped/disconnected/mock, and the "never blank the table on resubscribe or typo" rule is consistent with B66/B71/B84.
- Copy catalog (feature §6) is exact and English, consistent with CS-05.

## Planner deviations from ipc-contract v1.0 (§12 items 1–5)

Approved. `watch-batch` was already an event in v1.0; Channel + credit stays mandatory for logs/exec (§7.2). Coalesced, capped batches make credit unnecessary for watch.

## Decisions on open questions

- **Q1 (tasks.md test count):** the test file is the source of truth (18 tests in `pod_table.rs`). Implementer corrects the count in `tasks.md` when ticking.
- **Q2 (CS-05 deferrals without a home):** re-targeted in `docs/vi/TASKS.md` (this branch): row selection + letter keys → **CS-08**; `workbench.switchNamespace` (`Ctrl+Shift+N`) → **CS-16**; `auth-wait` sub-state + banner server-version → **CS-18**. All out of CS-06.
- **Q3 (ui-shell §5.3 pointer):** fixed in `ui-shell.md` — column resize/hide = CS-06b.
- **Q4 (`stopped`):** after `resource_unwatch` / `cluster_disconnect` the task is aborted and **no** `stopped` batch is required. When the feed ends for any other reason **without** a terminal status already sent (`tooLarge`/`failed` are terminal), the pump sends one best-effort `stopped` batch before removing itself. UI treats `stopped` as a no-op (B91).
- **Q5:** defaults confirmed (2000 for every scope; pods-specific command; constant until CS-07).
- **UI OQ-1** (chips non-interactive), **OQ-2** (arrows scroll until CS-08), **OQ-3** (dark-only evidence), **OQ-4** (`live-status` in the pods-view toolbar, view-scoped): accepted as written.

## Notes for the implementer

- Order: Rust first (`k8x-core` registry, `k8x-kube::pod_table`, `k8x-app` commands + pump, `just gen-types`), then UI. Keep bindings regenerated, never hand-edited.
- Use the frozen jsdom `observeElementRect` seam for the virtualizer (design.md §PodsTable) — CS-05 tests must stay green.
- Add `@tanstack/react-virtual` at exactly `3.14.26` (pinned); no other dependency.
- Do not modify committed acceptance tests. `watch.rs` (CS-03): only `fatal_watch_error` → `pub(crate)`.
- Never log payloads, selectors or bodies; pump `tracing` fields limited to subscription id, cluster id, counts.

VERDICT: APPROVED
Reviewed-Commit: 48f5878356dbe542d418bad8bf6a440432a99379

## Post-implementation (Claude, 2026-11-12) — security-reviewer findings

security-reviewer on `a01da05..d5bfd34`: **BLOCK** (HIGH-1). Fixed by Claude (red `323f96e`, then green):

- **HIGH-1** probes had no timeout; a cap-rejected watch left a detached task.
  → `PROBE_TIMEOUT` 30 s on each `list_metadata` probe (static `timeout` hint);
  probes race `out.closed()`; the feed task is gated on a `go` oneshot sent only
  after registration — a rejected call never touches the network.
- **MEDIUM-1** reload/closed window stranded subscriptions (tauri `emit_to` to a
  missing label returns `Ok`). → registry entry stores `window_label`;
  `on_page_load(Started)` + `WindowEvent::Destroyed` abort that window's watches
  (`SubscriptionRegistry::remove_where`); `cluster_connect` replacing an id
  aborts that cluster's watches.
- **MEDIUM-2** ReDoS guard bypass via bounded repeats / quantifier chains.
  → any repeat > 1 after a risky group is rejected; max 2 unbounded quantifiers.
- **LOW-1** disconnect race → connection re-checked (`Arc::ptr_eq`) under the
  watches lock before insert (lock order watches → connections, never nested elsewhere).
- **LOW-2** quadratic coalescer → uid index per segment, pruned on drain (50k resync: 59 s → 0.3 s debug).
- LOW-3: note only (pre-existing L1).

No wire/binding change (`just gen-types` = no diff); acceptance tests untouched.

Re-review: **MERGE-OK**. Residual MEDIUM-2 bypass (`a?`×n`a`×n, repeated `(a|aa)`) closed heuristically with `MAX_CHOICE_POINTS = 10` (optional `?` + `|` branches). Follow-ups (tracked): run regex matching in a Worker with a time budget; client-side read timeout for the post-gate watcher initial list (today bounded by unwatch/disconnect/window cleanup + cap).
