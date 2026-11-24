# Spec delta: resource-list

## ADDED Requirements

### Requirement: Shared status tone
Every kind SHALL render status and ready cells with a tone (ok, warn, err, info, neutral) shown as icon plus text plus colour. A ready cell `0/n` (n > 0) SHALL be err, `x/n` with 0 < x < n warn, `n/n` ok.

#### Scenario: Deployment 0/3
- WHEN a Deployment row has ready `0/3`
- THEN the cell has the err tone, an icon and the text `0/3`

### Requirement: Unified age
Ages SHALL use at most two units (`42s`, `14m`, `4h12m`, `3d4h`, `2y40d`); unknown is an em dash.

### Requirement: Header sort for every kind
Clicking a header SHALL cycle none, ascending, descending (or ascending and descending when `table.sortCycle` is `twoState`); the header SHALL expose `aria-sort`. Sorting is stable, tie-break namespace then name.

### Requirement: List states
A list SHALL show distinct loading, empty, no-match, forbidden, error and stale states. Forbidden SHALL NOT offer Retry.

### Requirement: Stable row identity
Row selection, focus and DOM ids SHALL derive from the object uid (fallback namespace/name), never from the row index.

### Requirement: Table settings
`table.sortCycle`, `table.confirmTypeThreshold`, `table.hiddenRowsOnFilter`, `table.rowMenuHover` SHALL exist with defaults `threeState`, 10, `unselect`, `hover`. Invalid file values SHALL fall back to the default with a warning that does not echo the value. `confirmTypeThreshold` SHALL be 0 or 5..=50.

### Requirement: Bulk actions reuse the single-object path
Bulk Delete, Restart (workloads) and Cordon (nodes) SHALL run sequentially through the existing prepare and execute flow, one live ticket at a time. There SHALL be no bulk Scale or Force Delete. Bulk Delete SHALL require typing the item count when count exceeds `table.confirmTypeThreshold` or the context is production.

#### Scenario: 12 deployments, threshold 10
- WHEN the user bulk-deletes 12 items
- THEN the dialog requires typing `12` and each item is prepared then executed in order; a failure is listed and the rest continue

### Requirement: Filter unselects hidden rows
With `table.hiddenRowsOnFilter` = `unselect`, rows hidden by the filter SHALL be removed from the selection.
