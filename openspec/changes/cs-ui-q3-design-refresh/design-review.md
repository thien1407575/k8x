# cs-ui-q3-design-refresh — Design review (spec owner)

VERDICT: APPROVED
Reviewed-Commit: 86d45d77c115fb83b4d9d14c532553b44532a8f0

Reviewed `proposal.md`, `design.md`, `tasks.md`, `specs/ui-refresh/spec.md`, `feature.md`, `ui-ux.md` and the red
tests against the mockup `docs/vi/design/mockups/design-refresh-v1.html` (39ff5842). Self-approved per DECISIONS #52.
The maintainer's taste verdict on the mockup is still open; a change of direction reopens this gate.

## Rulings (BINDING)
- B1 Row actions rest at `opacity-60`. R-1 is not used; `RowMenu.hit.test.tsx` stays unedited.
- B2 R-2 and R-3 confirmed: the row class `err` and the bulk slot `min-h-8` stay.
- B3 q3-7 (nil glyph dedupe) is DEFERRED: no visible change. Its red test `src/nilGlyph.test.ts` stays red by
  ruling and is the only accepted red at G2. No implementer may edit, skip or delete it.
- B4 q3-8 (mono weight) runs now, directly after q3-6 (not after q3-7).
- B5 The live state keeps `updated Ns ago`; only the tone becomes neutral.
- B6 `feature.md` and `ui-ux.md` were written by the spec owner from the approved mockup: accepted.
- B7 Order: q3-1, q3-2, q3-3, q3-4, q3-5, q3-6, q3-8. One slice per worker; only the files listed for that slice in
  `tasks.md`. A wrong test is escalated, never edited.
- B8 Mock and test data stay fake. No name from a real cluster in code, tests, docs or evidence.

## Not in this change
Live-audit layout defects (2026-11-30): top-bar overlap and wrapping, repeated context name, namespace popover
overflow, namespace scope reset, table widths and Pods/generic inconsistency, Inspector timestamps and tab content,
scrollbar buttons. They go to a follow-up change. The YAML-tab redaction defect is a separate Zone A/B change.
