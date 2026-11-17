# Review 23-2c (security-reviewer opus + Opus fix)

Diff: f9c3950..357ff66. `just guard` exit 0 (zoneA=4 inherited from 23-0 base, none in this slice).

Initial verdict: REQUEST CHANGES.

- MEDIUM (fixed, Opus): `on_window_closed` swept sessions BEFORE `release_window`; start paths do not take
  `pending_connects`, so a start registering between the sweep and the release passed its binding re-check
  and leaked (port-forward listener / exec shell / watch / logs / ticket) on a cluster still bound by
  another window. Fix = reviewer option (a): second idempotent `stop_window_sessions` after the release,
  inside `pending`; comments in lifecycle.rs + commands.rs corrected; new guard pin
  `on_window_closed_sweeps_sessions_again_after_the_release` (additive, no existing assertion changed).
- LOW (deferred to 23-3, Opus ruling OQ-2c-7): main `PageLoadEvent::Started` before `register_main` could
  make the first real reload skip teardown once. Tauri 2 runs setup before navigation, so unlikely; 23-3
  (window open flow, Zone A) registers main with an accurate `loaded` or pins the assumption with a test.
- NIT: 8444407 is not strictly whitespace-only (`let mut m` → `let m`, closure brace removal) — semantics
  unchanged, no assertion weakened; integrity-ack register line 3 already records it.

Checked OK: all 7 start paths fold `window_is_bound` into the `ptr_eq` failure branch (register → check →
cleanup); one `pending_connects` lock in close with `_locked` variants; lock order pending → registries →
connections → windows; no std mutex across await; poisoned locks fail closed; no unwrap/expect/panic, no
secret logging, no new deps, no unsafe.

Verdict after fix: APPROVE (pending reviewer confirmation of the fix).

## Re-review fd7f5f8 (security-reviewer, opus) — 2026-11-17

APPROVE. The second sweep runs after `release_window` while `pending_connects` is still held. A start after the unbind fails `window_is_bound` and cleans up after itself. A start that passed the check earlier is already registered, so the second sweep stops it. The new pin matches code, not the comment. LOW deferred to 23-3 (OQ-2c-7) is accepted.

**FINAL VERDICT: APPROVE** — 23-2c is code-complete. Next: 23-3 (Zone A, Opus + Fable).
