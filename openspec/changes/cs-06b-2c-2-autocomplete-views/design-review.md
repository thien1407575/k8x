# Design review — cs-06b-2c-2 (security carry-overs, type scale, namespace picker)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner `8bf42e3`, `f020398`; designer (Sonnet) `303ce2c`, `1ac9d86`;
qwen design review round 1 PASS (5 MINOR).

VERDICT: APPROVED
Reviewed-Commit: 1ac9d86

Implementation may start. Rulings below are binding for the implementer.

## Rulings
- **R1 (portal, D-6):** the namespace picker popover renders inline (no portal). This review makes that binding. If the
  titlebar clips it, use `position: fixed` anchored to the trigger. Escape closes it and focus returns to the trigger.
- **R2 (initial focus):** on open, focus the first option when the list is non-empty, otherwise the manual-entry input.
- **R3 (Apply disabled):** with 0 namespaces checked, Apply is `aria-disabled="true"` with the title `Select at least one namespace`.
- **R4 (empty list, Q1):** the empty list shows `No namespaces loaded yet — type a namespace name.` above the manual-entry input.
- **R5 (labels, Q3):** truncate long labels with `min-width: 0`, ellipsis and a `title` holding the full name. Labels are text
  nodes only.
- **R6 (typed-filter error text):** stays frozen for this slice (D-1). Follow-up: reword to a neutral, input-agnostic
  message in one constant together with its test literal.
- Type scale shrink (`text-sm` 14→13 px, `text-xs` 12→11.56 px) is accepted. The implementer runs every `App.*` tab-order
  test after adding the picker to the titlebar.
