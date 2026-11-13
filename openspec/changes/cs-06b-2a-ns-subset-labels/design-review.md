# cs-06b-2a-ns-subset-labels — Design review (Claude, 2026-11-13)

Reviewed: `feature.md` + `ui-ux.md` (commit `5eb3e2f`), against `proposal.md`/`design.md`/`tasks.md`/`specs/filter-ns-labels/spec.md` and the 63 committed acceptance tests (`c0ca0ea` `[red]`, incl. supersedes S1–S4).

## Process

- The qwen spec review returned PASS, with 1 MINOR (route deep-link gap, deferred to 2b).
- The qwen designer was blocked twice by the provider content filter. The docs were written by a Claude Sonnet subagent instead.
- The qwen design review returned PASS, with 5 MINOR.
- Final approval is Claude's (architect) per DECISIONS #28.
- Zone B (`pod_table.rs`, `describe.rs` visibility, `commands.rs`, `watch.rs`) — **security-reviewer is mandatory before merge**.

## Assessment

- **Coverage:** B1–B59 cover all 63 new tests; B53–B59 list the behaviours that have no dedicated test.
- **UXR-12 ruling holds:** N per-namespace watches (cap 6), never `-A` with local filtering. Opening and closing are serialized, and a superseded run closes every watch it opened. Failures are isolated per namespace (`ns-failures`), and the UXR-10 threshold applies to the merged set.
- **Labels are opt-in and bounded:**
  - Off by default, so the default wire bytes do not change.
  - Rust caps them at 32 labels, key ≤ 317 and value ≤ 63 characters, 4096 bytes total.
  - Secret-looking keys are redacted with the describe policy.
  - The UI renders them as text only.
- **Accepted:** deviations 1–7, supersedes S1–S4, and the defaults for Q1–Q9.

## Rulings on the qwen MINOR findings (docs are not re-spun; these rulings are binding)

1. Test names in the docs replace Unicode with ASCII (`→`, `—`). The committed test files are authoritative; the mapping is unambiguous.
2. `too many live subscriptions for this cluster (max 8)` is a test-fixture string. Production keeps the existing Rust message `subscription cap reached for cluster {cluster_id} (max 8)` and the UI shows the IpcError text it receives. Do not change the Rust message.
3. B11 (`--show-labels=value` error) cross-references B59, not B52.
4. The `subset empty` and `subset reconnecting` states reuse the unchanged CS-06 renderings. When every namespace is rejected synchronously, the result is the CS-06 `error-state` (B56). When every namespace fails asynchronously, the result is the all-failed view in ui-ux §2.4. These are two distinct paths.
5. `watch.rs` may receive a doc-only change (tasks.md). Its behaviour does not change.

## Notes the implementer MUST follow

1. Implement only against the frozen stub headers; do not change exported signatures, constants or tests (S1–S4 are already applied).
2. Implement the untested design.md behaviours exactly as design.md describes them:
   - the merged 50 000 hard cap;
   - the all-sync-rejected path, which goes to `error-state`;
   - usage columns hidden in subset mode;
   - `liveRef` pointing at the merged view;
   - the `--show-labels=value` parse error;
   - no watch change after a 7-namespace error.
3. Rust: labels are decoded and capped only when `include_labels` is true, never logged, and sanitized. No `unwrap`/`expect`/`panic!`/`unsafe` in production.
4. Do not touch `route.ts` behaviour; the deep-link guard for label flags lands in cs-06b-2b.
5. Regenerate `bindings.ts` only via `just gen-types`; never commit CRLF-only noise. No new dependency, no Zone A file.

## Follow-ups (cs-06b-2b / security review)

- `route.ts` `q` guard must reject `labelColumns`/`showLabels` (qwen spec-review MINOR).
- Q9: the merged hard cap counts committed rows only. After "Load anyway", up to 6 × 50 000 staged rows could exist transiently. Security review decides whether to count staging rows too.

VERDICT: APPROVED
Reviewed-Commit: 5eb3e2fe335e24ef22197232f2ce521fd802257a
