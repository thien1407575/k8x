# cs-h1c-error-body-cap — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `22fb0cf`), against `proposal.md`/`design.md`/`tasks.md`/`specs/response-hardening/spec.md` (frozen, commits `d348c2e`, `a1bf5bd`, `22e8389`) and the 40 committed acceptance tests (`error_body_cap.rs` 4 re-enabled + new, `alloc_amplification.rs`, `h1c_followups.rs`, `echo_connect.rs`, `InspectorEvents.strictmode.test.tsx`).
Reviewer: Claude (architect), per DECISIONS #28. Approves **all four steps**: H1c-1 (6A capped error-body reader via `Client::send` + `http_body::Body::poll_frame`), H1c-2 (cap-before-sanitize, running counters, metrics list container budget), H1c-3 (static `Service` reason, escaped echoes, `PodRow` sanitize), H1c-4 (`InspectorEvents` under StrictMode).

## Assessment

- B1–B26 cover every committed test; rulings Q1–Q7 recorded as decided (feature §9). DECISIONS #31 (maintainer, 2026-11-13): `http-body` direct dependency already added by Claude (`5094166`); `unsafe` confined to `alloc_amplification.rs` with `// SAFETY:`; `docs/agent` updated (`f48b140`).
- The allocation-counting tests turn the amplification findings of CS-17/CS-13a/CS-08b/CS-H1 into measured, red-then-green thresholds (64 MiB 403 body: 192 MiB → ≤ 4 MiB peak; 16 MiB C1 cell: 45 MiB → ≤ 1 MiB; metrics 2000×256: 35.5 MiB → ≈ 3.25 MiB).
- Re-enabling the 4 `#[ignore]` 6A tests is the planner's own tests following the maintainer decision — legitimate. No wire-shape change.

## Notes the implementer MUST follow

1. Steps in order H1c-1 → H1c-2 → H1c-3 → H1c-4; each `[green]` commit cites the tasks.md list of tests still red.
2. No new dependency beyond `http-body` (no `http-body-util`); no `unsafe` outside test files; no `Client::request`/`request_text`/`request_stream` on the four paths after H1c-1.
3. No `unwrap`/`expect`/`panic!` in production; no tracing of bodies; do not edit acceptance tests; never commit line-ending-only `bindings.ts`.
4. test-integrity findings expected: the `unsafe` lines in `alloc_amplification.rs` + the manifest edge from `5094166` (Claude acks with `integrity-ack`).

VERDICT: APPROVED
Reviewed-Commit: 22fb0cfd52983bc8f412d3a337f6fbf5b782b158

## Post-implementation security review (Claude, 2026-11-13)

security-reviewer: **MERGE-OK** — no HIGH/MEDIUM. `fetch_capped` (4xx/5xx ≤ 64 KiB+1 then drop, no pre-allocation, Status only within cap and code == HTTP status), the test-only counting allocator (sound, confined to `tests/`), window masking (no credential survives at the edge), `CapBuf` (≤ 256 chars) and the H1c-3/H1c-4 fixes verified. test-integrity: 12 findings acknowledged (`integrity-ack`, Claude — DECISIONS #31).
- **LOW-1 fixed before merge:** `docs/agent/03-security.md` rule scoped to the four raw-GET paths, listing the tracked uncapped `Api<Pod>` exceptions.
- **Follow-ups:** LOW-2 (Zone A) `auth/mod.rs` build-error summary and `client.rs` `KubeconfigError` formatting → `sanitize_capped(…, 160)`; LOW-3 tests for trailers / zero-length frames / mid-body disconnect in `fetch_capped`; LOW-4 duplicate `items`/`containers` keys restart decoding (bounded, informational); LOW-5 add `#![forbid(unsafe_code)]` to every crate root so DECISIONS #31 is compiler-enforced; residual uncapped `Api<Pod>` paths (shared capped GET helper).
