# G2 whole-change review — cs-ui-q4-layout-fixes (Zone C)

Scope: 0f0f0068..b1d4fb47 (`ui/src/**` and this change's OpenSpec files only). Reviewer: spec owner (Fable interactive
session 9772d86a, 2026-11-30), full production diff read by hand.
Verifier: every slice PASS (q4-1..q4-4, q4-6..q4-8); q4-5 returned BLOCKED and was closed by ruling R-q4-1.
Final run at c016f3ee: `just ui-check` 510 files / 5191 tests passed, `tsc` and `eslint` clean; zone-guard zoneA=0 zoneB=0.

**Verdict: APPROVED_WITH_CONDITIONS** — no BLOCKER/HIGH, no fix round needed.

- Conformance B1-B8 OK. Changed files are inside the slice allow-lists; no zone, `crates/**` or dependency change.
- B8 holds: `InspectorView.tsx` and `ObjectBody.tsx` change the section title string only; loader, masking and every
  redaction path are untouched.
- B3 holds: q4-2 keeps the last scope per cluster in a ref inside `App.tsx`; `stickyNamespace` and `shellStore` are
  unchanged; no ESLint disable comment.
- Accessibility: text moved out of sight stays exposed (scope reason and pill context name `sr-only`, metric reason
  `title` + `sr-only`, Created / Since / Running instants in `title`). Focus rings and hit targets are unchanged.
- Hand review of the untested time formatting (`ObjectBody.createdText`, `ConditionsTable.sinceText`,
  `InspectorView.relativeInstant`): an unparseable value falls back to the raw text, a missing one to the empty glyph,
  and a future instant clamps to 0s. OK.

## Conditions
- C1 `ResourceTable.test.tsx` edit (R-q4-1) needs the maintainer `integrity-ack` label. If the maintainer prefers
  Namespace first, revert 31ed1c7e and the column order part of da245262.
- C2 Live WebView2 check on the new build (EVD-cs-ui-q4-3): scrollbar arrows gone, lone context icon in the pill,
  right edge of narrow `w-max` tables, title bar at 1024x700.

## Follow-ups (CS-H2, not blocking)
- MINOR `InspectorView.tsx`: three helper functions sit between import statements; move them below the imports.
- MINOR Relative "ago" texts in the Inspector do not tick while the panel stays open (same as the existing
  `ObjectBody` behaviour).
- MINOR Three copies of the "instant to `Nd ago`" helper; fold into one function in `lib/inspect`.
