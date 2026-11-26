# CS-55 — UI/UX (short; no mockup)

- **Header**: `Status` becomes a button with the same look as the `Name`, `CPU`, `Ports` header buttons (`sortButtonClass`: CSS border triangle, no glyph, no extra text node; DECISIONS #36). Header text stays exactly `Status`, so existing role/name queries keep working.
- **Direction**: triangle up = ascending = most severe first; triangle down = descending = healthiest first. Same indicator semantics as the other headers; no extra legend.
- **Cycle**: none, asc, desc, none (the CS-06b-2b / CS-40 cycle). Not configurable here (the `twoState` setting of CS-35 applies to generic tables only).
- **Accessibility**: `<th aria-sort="none|ascending|descending">`; the button is keyboard-focusable and activates with Enter/Space (native button). The status chip already has icon + text + colour (never colour alone), so the sort has no new colour dependency.
- **Takeover**: starting the Status sort resets every other sorted header to `aria-sort="none"` and clears any `--sort-by` chip from the filter bar (as the Ports/CPU sorts do).
- **Hidden column**: if `Status` is hidden in the Columns menu there is no header and no sort.
- **Empty / loading / error**: unchanged; the sort applies only to rendered rows.

## Status chips (amendment 2026-11-26)

- **Placement**: one row of four chips directly under the filter input, same column, live Pods tab only. Order is fixed: Running, Pending, Failing, Completed.
- **Look**: small pill buttons with the text label and a count (`Failing 3`). Text labels are allowed here because they are filter tokens, not action buttons (DECISIONS #57). Off: neutral border. On: filled background plus a check mark and a heavier border, so the state is never colour alone.
- **Tone cue**: a status dot reuses the `toneOfStatus` colours (Running ok, Pending warn, Failing err, Completed neutral/ok) next to the label; the label and count carry the meaning.
- **Accessibility**: `<div role="group" aria-label="Filter by status">`; each chip is a native `<button type="button" aria-pressed>` (Enter/Space), at least 24px high, with a visible `focus-visible` ring. The count sits in its own element so the label stays readable.
- **Behaviour**: click toggles; several on = OR; AND with the typed filter and namespace scope. Esc in the filter bar turns every chip off. A chip with count 0 stays clickable (the table then shows the empty state of the filter).
- **Empty**: when chips hide every row the existing "no rows match" empty state shows; no new copy.
- **No mockup**: the chips follow the existing filter-row pill style; the maintainer reviews it in the demo build (DECISIONS #32).
