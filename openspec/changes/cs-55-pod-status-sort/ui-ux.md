# CS-55 — UI/UX (short; no mockup)

- **Header**: `Status` becomes a button with the same look as the `Name`, `CPU`, `Ports` header buttons (`sortButtonClass`: CSS border triangle, no glyph, no extra text node; DECISIONS #36). Header text stays exactly `Status`, so existing role/name queries keep working.
- **Direction**: triangle up = ascending = most severe first; triangle down = descending = healthiest first. Same indicator semantics as the other headers; no extra legend.
- **Cycle**: none, asc, desc, none (the CS-06b-2b / CS-40 cycle). Not configurable here (the `twoState` setting of CS-35 applies to generic tables only).
- **Accessibility**: `<th aria-sort="none|ascending|descending">`; the button is keyboard-focusable and activates with Enter/Space (native button). The status chip already has icon + text + colour (never colour alone), so the sort has no new colour dependency.
- **Takeover**: starting the Status sort resets every other sorted header to `aria-sort="none"` and clears any `--sort-by` chip from the filter bar (as the Ports/CPU sorts do).
- **Hidden column**: if `Status` is hidden in the Columns menu there is no header and no sort.
- **Empty / loading / error**: unchanged; the sort applies only to rendered rows.
