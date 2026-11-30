# cs-ui-q4-layout-fixes — Design review (spec owner)

VERDICT: APPROVED
Reviewed-Commit: 46e9f2cee6f27474b64f6c695f69d14e1c935db5

Reviewed `proposal.md`, `design.md`, `tasks.md`, `feature.md`, `ui-ux.md` and the slice table of red tests against
the 2026-11-30 live-audit findings (1)-(8). All eight groups are covered or shown as already fixed by cs-ui-q3.
Self-approved per DECISIONS #52. Zone C only; no `security-reviewer` run is needed.

## Rulings (BINDING)
- B1 OQ-1 to OQ-6: the recommended option of each is accepted as written in `design.md`.
- B2 cs-ui-q3 rulings stay binding: row actions rest at `opacity-60`, row class `err`, bulk slot `min-h-8`.
  The light-theme row-action contrast (R-G2-q3-2) stays in CS-H2 and is not part of this change.
- B3 q4-2: if ESLint rejects reading or writing a ref during render, keep the same behaviour with component state
  adjusted during render (still `App.tsx` only, still no change to `stickyNamespace` or `shellStore`). No ESLint
  disable comment.
- B4 Order: q4-1, q4-2, q4-3, q4-4, q4-5, q4-6, q4-7, q4-8. One slice per worker; only the files listed for that
  slice in `tasks.md`.
- B5 Workers verify with `just ui-check` only (the `pnpm` lines in `tasks.md` are for the spec owner). A slice
  passes when `tsc` and `eslint` are clean and every failing test belongs to a LATER slice in the `tasks.md` table.
  After q4-8 the run is fully green.
- B6 A wrong or conflicting test is escalated, never edited, skipped or deleted. The two possible `integrity-ack`
  edits named in `design.md` (OQ-1 pill icon, OQ-4 `scrollbar-color`) are decided by the spec owner after the
  live check, not by a worker.
- B7 Fake or demo data only in code, tests, docs and evidence. No name from a real cluster.
- B8 q4-7 changes the YAML section label only. The manifest loader, masking and every redaction path are untouched.

## Rulings after G1
- R-q4-1 (2026-11-30, q4-5 escalation): `ResourceTable.test.tsx` "all namespaces: Namespace column first" pinned
  the order that F7 replaces. No ratified decision pins that order. The spec owner changed that one assertion to
  `headers().slice(0, 2)` equals `["Name", "Namespace"]` (same strictness, new order). This is an edit of an
  existing test: the maintainer confirms it with the `integrity-ack` label at merge.

## Notes for G2
- `w-max` tables: check live that a narrow table (Namespaces) does not look ragged at its right edge; a filler
  treatment is a follow-up, not a reason to return to `w-full`.
- OQ-1 lone context icon in the status pill and OQ-4 scrollbar arrows are confirmed on the live build.
- `ObjectBody` and `ConditionsTable` time formatting has no red test: review the diff by hand.

## Not in this change
The Inspector YAML-tab redaction gap (separate Zone A/B change, waits for the maintainer). CS-H2 follow-ups from
`cs-ui-q3-design-refresh/g2-review.md`.
