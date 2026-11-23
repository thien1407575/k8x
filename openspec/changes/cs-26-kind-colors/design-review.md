# CS-26 design review (G1, DECISIONS #46)

Reviewer: Opus 5.5 (interactive session 060af4bf), 2026-11-19.

## Maintainer design approval

- Colours R-26-1..4: approved 2026-11-18.
- Mockup v7 (`mockup.html`), covering Terminal button, main-tab preview/pin, Inspector keeps only pinned tabs, and panel pin settings: maintainer 2026-11-19 "duyệt v7 và #45". The panel-pin section heading in the mockup still says "chưa duyệt". It is treated as approved because the maintainer approved v7 as a whole. This is flagged to the maintainer in the session reply.

## Technical rulings (Opus)

- R-26-5..9 (design.md): accepted.
- OQ-26-14..19: the planner recommendations are accepted (commit 15beb7d):
  - Terminal chord: `mod+\`` with fallback `mod+shift+\``. `agentAllowed:false`.
  - Main pins persist. Inspector pins do not persist.
  - `yaml`, `diff`, session kinds and `closeRequiresConfirm` tabs are never preview-eligible.
  - Palette goto is unchanged.
  - Duplicate pins both tabs.
  - Panel pins default to `true`, with no migration.
- Slice split accepted:
  - 26-0 and 26-0b: Zone A, Opus writes, Fable 5.2 reviews the code (#41).
  - 26-1..26-6: Zone C.
- The `layout.test.ts` assertion change for unpersisted right-zone pins is pre-acked as IA-26-4-a. It is a semantic change required by the approved design (Inspector pins not persisted), and it is listed in the tasks.md integrity-ack addendum.

## Security (design level, Zone A 26-0b)

26-0b adds three boolean keys with absent-key defaults to the settings schema. There is no new IPC surface, no path or command input, and no secret material. The threat model rows in design.md cover the schema and the inline style sink. Fable 5.2 reviews the 26-0/26-0b code at G2.

## Maintainer pin ratification (DECISIONS #48, 2026-11-19)

The maintainer ratified the pin principles: main-zone pins persist, Inspector pins are not persisted, and the v7 panel-pin section is approved. This matches R-26-5..9; no design doc changes.

## Conditions

- The 26-0b/26-4/26-5/26-6 red tests must be committed before their slices run. Commits that only add tests do not invalidate this approval.
- Any later edit to feature.md, ui-ux.md, design.md or specs/ invalidates this approval until the diff is re-reviewed.

VERDICT: APPROVED
Reviewed-Commit: 15beb7d
