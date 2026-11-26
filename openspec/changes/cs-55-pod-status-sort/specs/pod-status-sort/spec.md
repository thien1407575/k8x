# pod-status-sort — spec delta (CS-55)

## ADDED Requirements

### Requirement: Pods Status header sort
The live Pods table SHALL make its `Status` header a sort control that cycles none, ascending, descending, none, and SHALL expose the state through `aria-sort` on the header cell.

#### Scenario: cycle and aria-sort
- **WHEN** the user clicks the Status header three times
- **THEN** `aria-sort` reads `ascending`, `descending`, `none` in turn and the rows return to their default order after the third click

#### Scenario: severity order
- **WHEN** the Status sort is ascending
- **THEN** pods are ordered by tone err, warn, info, ok, neutral (`toneOfStatus`), then by status text, then by namespace and name; descending reverses tone and status text and keeps namespace and name ascending

### Requirement: One header sort at a time
At most one of the kubectl column sort, the CPU/MEM sort, the Ports sort and the Status sort SHALL be active; starting one SHALL clear the others and their `aria-sort` SHALL read `none`.

#### Scenario: starting another sort
- **WHEN** a Status sort is active and the user clicks the CPU, Ports or Name header (or the reverse)
- **THEN** the Status header reads `aria-sort="none"` and the other sort is active

### Requirement: Status sort is never a kubectl sort
A Status sort SHALL NOT add or keep a `--sort-by` in the filter or in "Copy as kubectl", and `.status.phase` SHALL stay rejected as a `--sort-by` path.

#### Scenario: copy as kubectl
- **WHEN** a filter `--sort-by=.metadata.name` is applied and the user starts the Status sort, then copies as kubectl
- **THEN** the filter has no sort and the copied command has no `--sort-by`
