# Design review — cs-06b-2c-3 (autocomplete from cache, named-view shape, switchNamespace gate)

Reviewer: Claude (spec owner, DECISIONS #28). Inputs: planner `692c811`; designer (Sonnet) `5d1ea31`; qwen spec review PASS;
qwen design review round 0 PASS (5 MINOR).

VERDICT: APPROVED
Reviewed-Commit: 5d1ea31

Implementation may start. Rulings below are binding for the implementer.

## Rulings
- **R1 (State B wireframe):** design.md D-1 is authoritative. A bare `-` lists the first 8 flags in `SUGGEST_FLAGS` order, and
  `--` lists long flags only (max 8). The wireframe counts are illustrative.
- **R2 (B19):** `makeView` also rejects column params over 512 chars with `VIEW_TOO_LARGE_MESSAGE`, checking size first.
- **R3 (EVD-1):** use the extended list from feature.md/ui-ux.md (truncation, 200 % zoom, live-region check). Deferred pre-demo
  (DECISIONS #32).
- **R4 (inline listbox):** cs-06b-2c-1 R2 applies. Render inline. If an ancestor's `overflow` clips the list, use
  `position: fixed` anchored to the input.
- **R5 (warning glyph):** `⚠` in wireframes is a depiction only. Render the existing SVG `Icon name="warning"` (DECISIONS #36).
- **Spec-owner rulings:**
  - Tab accepts the highlighted option (option 0 by default).
  - A polite live region announces the suggestion count and is silent at 0.
  - The `switchNamespace` gate keeps `*` valid.
