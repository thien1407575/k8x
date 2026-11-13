# cs-h1-response-hardening — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `cd45459`), against `proposal.md`/`design.md`/`tasks.md`/`specs/response-hardening/spec.md` (frozen, commits `f9bf859`, `b73723b`, `58d844a`, `8f53723`) and the committed acceptance tests (`response_hardening.rs` 25, `echo.rs` 4, `error_body_cap.rs` 4 ignored, `text.invisible.test.ts` 39, `usage.hardening.test.ts` 3, `InspectorEvents.inflight.test.tsx` 2).
Reviewer: Claude (architect), per DECISIONS #28. **Approves both steps, H1a then H1b, on one branch.** Item 6A (B27) stays deferred pending the maintainer (Q3); the implementer does 6B only.

## Assessment

- B1–B26 cover every committed test; B5 (logs 401/403) and the 6B documentation (B16) map to evidence + review. No frozen test is superseded (design.md §Superseded tests).
- Consolidates the security-review follow-ups of CS-08a/CS-15/CS-17 A/CS-13a-1/CS-08b-1: server `reason` token filter + static decode errors (no body/serde echo); decode-time caps with `IgnoredAny` instead of `serde_json::Value` trees (metrics items/containers/usage, table cells/priority/remainingItemCount, discovery entries incl. out-of-order buffers, events narrow struct); honest module docs on the error-body path; one shared invisible-character policy (Rust + UI); escaped caller echo; forced-discovery throttle; RefreshGate finite floor; events single in-flight + coalesced refresh; body-phase slow-loris guards.
- Rulings Q1, Q2, Q4, Q5 and the planner deviations are recorded as decided (feature §9). No wire-shape change, no dependency, no Zone A.

## Notes the implementer MUST follow

1. Do H1a fully (tasks.md steps for H1a, all its tests green, commit `[green]`) before H1b; only the files listed per step.
2. Keep the 4 `#[ignore]` tests in `error_body_cap.rs` ignored; do not add `http-body`/`http-body-util` or any dependency.
3. No `serde_json::Value` in the new decode paths except where design.md explicitly allows a capped writer; no `unwrap`/`expect`/`panic!`/`unsafe`; no `tracing` of bodies/names/selectors; do not edit acceptance tests; never commit `ui/src/lib/bindings.ts` line-ending-only changes.
4. `just check`, `just ui-check`, `BASE_REF=ai/cc/p1-integration just guard` (expect only the 4 documented `integrity-ack` findings) before RESULT.

## Follow-ups (not blocking)

- Q3 (maintainer): direct `http-body` dependency for the capped error-body reader (6A); until then the limit is documented (6B).
- Residual (ipc-contract §20.3): `Api::get`/`Api::list`/log pre-check paths have no k8x byte cap and kube logs bodies at `warn` on decode errors — shared capped GET helper later.

VERDICT: APPROVED
Reviewed-Commit: cd45459c70a1428c7caf5cd46ee82dbb084f14da

## Post-implementation security review (Claude, 2026-11-13)

security-reviewer: **MERGE-OK** — no HIGH, no MEDIUM. Cross-check: every CS-08a/CS-13a/CS-17/CS-08b finding in scope is fixed, except 6A (deferred → now approved by the maintainer, see CS-H1c). test-integrity: the 4 `#[ignore]` findings in `error_body_cap.rs` are acknowledged (`integrity-ack`, Claude).
Follow-ups → **CS-H1c** (with 6A `http-body` + allocator-counting tests, both approved by the maintainer 2026-11-13):
- L1 `map_kube_error` `other` branch echoes `Display` (exec-plugin stdout/stderr fragment) unsanitized → static reason for `Service`/`Auth`, sanitize the summary, fix the comment, add a test.
- L2 two raw echo sites: `k8x-app/src/commands.rs:109` (cancelled connect), `k8x-kube/src/logs.rs` `validate_log_request` (pod `{:?}` uncapped, namespace raw) → `escaped_preview`.
- L3 **functional**: `InspectorEvents` deadlocks under React StrictMode (dropped result never clears `inFlightRef`) → reset refs on unmount or track in-flight req id; StrictMode test.
- L5 sanitize-before-cap amplification + O(cap²) `chars().count()` in table cells/row names/event text → `.take(cap+1)` before `neutralize_char`, running counter.
- Later: L4 backend single-flight + negative-cache backoff for discovery, backend caps for events/usage IPC; L6 shared container budget for metrics lists; L7 general Default_Ignorable rule; L8 `PodRow.status` unsanitized (CLI terminal-escape injection via `pods/status`).
