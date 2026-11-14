# Design review — cs-06b-2c-columns-autocomplete (slice 2c-1)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner output (`c1d98bf`, `056554a`, `1408727`, `11217e6`),
designer docs `1df2d3b` (feature.md, ui-ux.md), qwen spec review PASS (1 MINOR), qwen design review PASS (5 MINOR).

VERDICT: APPROVED
Reviewed-Commit: 1df2d3b

Implementation may start. Rulings below are binding for the implementer.

## Rulings

- **R1 (ui-ux.md S11):** numbers in the too-large warning are plain digits exactly as App.tsx renders them
  (`has 50001 pods`, `limit of 2000`). The space-grouped numbers in the wireframe are illustrative only. No formatting change.
- **R2 (Columns menu, OQ-1):** no portal is required. Render the menu with the existing in-tree popover pattern. Use a
  portal only if the menu is clipped by the table scroll container. Either way, Escape closes it, focus returns to the
  trigger, and the menu stays inside the window.
- **R3 (Reset disabled, OQ-2):** when the columns are at their defaults, the Reset item is `aria-disabled="true"` with the
  title text `Columns are already at their defaults`.
- **R4 (S8 empty state CTA):** out of scope. Follow-up: the ns-switch CTA for ui-shell §7 `empty:no-object`.
- **R5 (agent `invalid route`, OQ-3):** keep the generic text (L3 no-echo). Agent guidance goes in the CS-20 skill pack docs.
- **R6 (openOutcome residual, design.md):** App MUST update `shellRef.current` synchronously inside its dispatch wrapper
  (`shellRef.current = shellReducer(shellRef.current, action)` before `setState`), so two dispatches in one React batch
  never run the L4 pre-check against stale state. The security reviewer verifies this.
- **R7 (Deviation 5):** accepted for 2c-1. `parseFilter` rejecting control/bidi characters goes to the security reviewer at
  merge time. If the reviewer requires it, it becomes a 2c-2 item (parse.ts is outside this slice's file list).
- **Spec review MINOR (PodsColumnsMenu return type):** the frozen signature is `JSX.Element | null`.

## Follow-ups
- Zone B `labelKeys` allow-list (separate slice).
- cs-ui-q2 type scale is folded into cs-06b-2c-2 (2026-11-14 optimization).
