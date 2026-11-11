# cs-04-logs — Design review (Claude, 2026-11-11)

Reviewed: `feature.md` (CLI-only change → no `ui-ux.md` required).
Reviewer: Claude (architect), per DECISIONS #28 (maintainer delegated approval to Claude).

## Process note — gate violation

Commits `699f4f0` ([red]) and `52b9fcb` ([green]) were produced by a queued OpenCode worker that kept running after the queue was stopped, **before** this design was approved. They are kept (not reverted) because they implement the security-review findings agreed earlier, but they are treated as unreviewed code: the fix round below must bring them in line with this approval, and the verifier must check them.

## Findings & decisions

- **Q1 — `K8xError::Config` as usage class (M1): ACCEPTED for CS-04.** `k8x-core` is outside the Allowed files. Record in `design.md` that invalid user-supplied names map to `Config` → exit 1. Follow-up (separate change, Zone B `k8x-core`): a dedicated invalid-input variant; also re-word "config error at" for argv input.
- **Q2 — `design.md:51` contradicts L1: FIX in this round.** Update `design.md` to "fixed reason, never echo `status.message`" and delete the stale "sole documented exception" wording in `logs.rs` module docs and `map_log_error` doc comment.
- **Q3 — test integrity:**
  - (a) `validation_accepts_legal_names` 253-char fixture rewritten as four dot-separated labels — **APPROVED**: a 253-char single label was never a valid DNS-1123 subdomain (each label ≤ 63). Justify in the commit body.
  - (b) `pump_lines_caps_huge_line` — **REJECTED weakening.** `52b9fcb` removed the assertion `xs == MAX_LINE_BYTES + 500` ("no content silently dropped"). Restore the committed assertion exactly as in `699f4f0` and implement **chunking**: an over-cap line is delivered as consecutive chunks of ≤ 1 MiB content, each non-final chunk suffixed " …[truncated]"; no content dropped; per-line read stays bounded. (B17 in `feature.md` is the contract.)
- **G1 — add a byte-fixture unit test** for the mid-stream transport-failure path: a reader returning an `io::Error` (not `InvalidData`) → `K8s{Unknown}` with "log stream interrupted" reason and the re-run hint (B14). New test only; do not edit existing tests.
- **G2 — review-only:** B8 stderr move, B20 diagnostic text, B21, B22, B23 are accepted as review/evidence items; record them in `tasks.md` DoD as "review-only (no automated test)". `EVD-cs-04-3` must show the stderr move and `| head -2` exit 0 on kind.
- **L5** (open-stream timeout, non-follow) — add as a follow-up line in `tasks.md`; not built here.

## Scope for the fix round (implementer)

Allowed files unchanged (`crates/k8x-kube/src/logs.rs`, `crates/k8x-kube/tests/logs.rs`, `crates/k8x-cli/src/commands.rs`, `openspec/changes/cs-04-logs/**`). No new dependency, frozen signatures unchanged.

VERDICT: APPROVED
Reviewed-Commit: f0e676907ca899b1730c078b14082e20f3a799b2
