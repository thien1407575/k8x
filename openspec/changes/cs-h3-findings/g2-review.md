# CS-H3 G2 review

## G2-H3-1 (reviewed 0c510c2..9e3582f)
- Verdict: APPROVE-WITH-NITS (claude-opus-5-5 security-reviewer; Opus accepts). No Critical/High/Medium.
- Verified: H3-1..H3-7 fixed in code; G1 C1/C2/C3 met in code; OQ-1 = layout.rs comment only; 007a434 is rustfmt/clippy-only
  (no assertion change, precedent ca2c727/94c7d55); allowed files only; `cargo nextest run -p k8x-term` 139/139.
- Carry (non-blocking, fold into a later H3 slice or follow-up):
  - LOW-1 mod.rs `zsh_conflict`: zsh long options ignore case and `_`/`-` (`--no_rcs`, `--NO-RCS`, `--noRcs`) -> not flagged.
    Effect: integration silently off, nonce file stays in the 0700 dir until cleanup; no mark forgery. Fix: normalize `--` args
    (lowercase, strip `-`/`_`) before comparing to `norcs`, or fail closed on unknown long options.
  - LOW-2 residual: the user's `.zshenv` (pre-existing) and `.zprofile` (H3-7) run while `$ZDOTDIR/.zshrc` (nonce) is on disk.
    Not required by C3; record in design.md residuals; candidate fix = separate self-deleting nonce file.
  - NIT `.zprofile` is also written for non-login zsh (unread, no nonce) -> add a comment.
  - NIT the C2 lint keys on the word "nonce"; renamed comparisons would slip by (mitigated by the ct_eq-in-parse_payload lint).
  - NIT H3-6 (`cfg(unix)`) has only a source lint on Windows; CI Linux must be green before merge to p1-integration.

## G2-H3-2 — APPROVE-WITH-NITS (2026-11-21)

Reviewer: Sonnet react-reviewer (Zone C), diff `9640e58..63afa76`. No HIGH/MED findings.
Production files: App.tsx, TerminalView.tsx, layout.ts, linkify.ts only (Allowed list). H3-9..H3-15 implemented
per design, not by special-casing tests: H3-11 flush before rebind under the old binding (never rejects, seq
token keeps supersede); H3-12 static `loadFailed` toast + null baseline until Reload; H3-13 baseline restored
only if still the optimistic one; H3-14 pure twin drop (unpinned, session-less, same identity); H3-15 key is
`"\0empty"` — Opus confirmed the old literal was the raw bytes NUL+`empty`, so the runtime value is identical;
`grep -c -a -P "\x00" ui/src/App.tsx` = 0.

Verification by Opus after 63afa76: tsc clean, eslint clean, vitest 274 files / 2588 tests pass,
`BASE_REF=8b1f2d9 just guard` zone-guard OK (zoneA=0, zoneB=0), test-integrity OK.
Integrity: 63afa76 (Opus) removed only the unused `fireEvent`/`screen` imports from READ-ONLY
TerminalView.h3.test.tsx (worker BLOCKED on lint); no assertion changed.

Nits (carried to H3-A sweep or later, non-blocking):
- NIT-1: `layoutSave` throwing synchronously would reject `flushLayoutSave` and block `connectAnd`; wrap as
  `Promise.resolve().then(() => layoutSave(wire))`.
- NIT-2: comment the silent return when `connectAnd` is superseded during the flush await.
- NIT-3: comment the intentional render-time `flushLayoutSaveRef.current = ...` latest-ref assignment.

## G2-H3-A + whole-change merge gate — APPROVE (2026-11-21)
- H3-A (Zone A): security-reviewer Fable 5.2 APPROVE-WITH-NITS on 0f11301 (`security-review-h3-a.md`); LOW-1..3 and
  NIT-2/3 folded as test-only additions (43c1208, aca7f8b); no production change after review.
- Whole change `efedf11..aca7f8b`: every slice has its own G2 (H3-1, H3-2, H3-A); `just check` GREEN at 0f11301
  (1458/1458); k8x-config 111/111 after the test additions; `BASE_REF=efedf11 just guard` zone-guard OK (Zone A =
  layout_store.rs + layout_store_h3.rs, Zone B = k8x-term integration + k8x-app layout), test-integrity: one finding
  acked by Opus (standard `#![allow]` header of the new test file, see security-review-h3-a.md).
- Carried (non-blocking, to a later UI touch of App.tsx): G2-H3-2 NIT-1..3; G2-H3-1 LOW-1/LOW-2 residuals.
