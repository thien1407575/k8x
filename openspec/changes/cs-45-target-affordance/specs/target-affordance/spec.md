# Spec delta — target-affordance

## ADDED Requirements

### Requirement: Minimum hit target token
The UI SHALL define `--spacing-hit: 24px` in `@theme`; every `IconButton` variant SHALL carry `min-h-hit` and the icon-only variant `min-w-hit`.

#### Scenario: icon-only button
- WHEN an `IconButton` renders without `text`
- THEN its class list contains `h-6 w-6 min-h-hit min-w-hit` and `focus-visible:ring-2`

### Requirement: Row actions are always visible
The row ⋯ trigger SHALL NOT use `opacity-0` in any `table.rowMenuHover` mode. `hover` mode SHALL render it dimmed (`opacity-60`) and restore full opacity on row hover, focus and selection; `always` renders full strength. It SHALL be >= 24px.

#### Scenario: hover mode
- GIVEN `table.rowMenuHover = "hover"`
- THEN the trigger has `opacity-60`, `group-hover:opacity-100`, `focus-visible:opacity-100` and no `opacity-0`

### Requirement: Distinct Logs and Density icons
The `logs` and `density` icons SHALL have different drawings and neither SHALL be a pure stack of horizontal lines.

### Requirement: Icon-only action buttons
Action buttons SHALL be `IconButton` with `aria-label`, tooltip, >= 24px hit target and a visible focus ring (#57). Text remains on dialog confirm/cancel, destructive buttons and empty-state CTAs.

### Requirement: Table typography
Table cells SHALL use the sans face except names and ids, which use `.mono`.

### Requirement: Neutral sidebar chrome
The active sidebar row marker SHALL be neutral (never `border-accent`/`bg-accent`); the group colour marker SHALL be a rounded square painted from the group token. The cluster name SHALL appear once in the window chrome.
