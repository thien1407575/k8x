# cs-55-pod-status-sort — G1 design review (Opus, 2026-11-26, headless ops tick)

Reviewed (docs @ 0d1beb1, reds @ 5469a19 + dafc5c8): proposal.md, design.md (frozen §2.1-§2.6), tasks.md, ui-ux.md, feature.md, specs/pod-status-sort/spec.md and the six [red] acceptance files.
Reviewer: Claude Opus, self-approval per DECISIONS #52. Zone C only (no Zone A/B file; design §5).

## Facts spot-checked in code (cs-55 @ HEAD)
- `PodsTable.tsx:97` `HEADER_SORT_COLUMN` without Status, own-property guard at :802 — OK.
- `PodsUsageTable.tsx:48,102` forwards `...tableProps` — new `statusSort` prop needs no edit there — OK.
- `App.tsx` `handlePortsSort` (3088), `handleClear` (3008), `filteredRows = applyLocalFilter(...)` (4791) — OK.
- `statusTone.ts` `TONE_RANK` err..neutral and own-property `toneOfStatus` (:55) — OK.

## Red-test verification (executed at G1)
`pnpm exec vitest run` on the six files: **6 files failed, 51 tests failed** (stubs). Canvas `getContext` warnings are jsdom noise.

## Assessment
- Part A (header sort) clones the proven ports/usage pattern (exclusive sorts, keyed by `dedupeKey`, `sort=null` while active); comparator is pure, total and tie-broken by namespace/name. Good.
- Part B (status chips): fixed 4-chip grouping is grounded in the real `pod_row` status words; first-match order (failing before pending) correctly puts `Init:Error` in Failing. Chips are App state, not AST, so Copy-as-kubectl and the route codec stay unchanged (tests pin it). Untrusted status text only compared, never used to build regex/markup; hostile-word tests present. a11y: native buttons, `aria-pressed`, 24px, focus ring, non-colour pressed cue (DECISIONS #57 text-label exemption justified: filter tokens).
- Allowed-files list is tight; App.tsx edits enumerated. Rebase risk with CS-46/CS-54 (App.tsx) noted in design §4 — the 55-1 worker must rebase on the current branch tip, not resolve by editing tests.

## Rulings on open questions (provisional, recommended options; listed in STATE.md "Maintainer pending")
OQ-1 Ready sort: out of scope. OQ-2 not persisted. OQ-3 asc = most severe first. OQ-4 route round-trip: follow-up CS. OQ-5 keep counts. OQ-6 Terminating/Unknown in no chip. OQ-7 Running = status word only. OQ-8 extend WORD_TONE in a CS-35 follow-up.

VERDICT: APPROVED
Reviewed-Commit: 0d1beb10f0141851bc68ee8acbb67c7ccd24c83b
