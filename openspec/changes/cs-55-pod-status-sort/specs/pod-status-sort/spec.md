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

### Requirement: Status quick-filter chips
The live Pods filter row SHALL show exactly four toggle chips, Running, Pending, Failing and Completed, that filter the loaded pods by status with one click and no typing. Each chip SHALL expose `aria-pressed`, a text label, a visible focus ring and a hit target of at least 24px.

#### Scenario: one click filters
- **WHEN** the user clicks the Failing chip
- **THEN** `aria-pressed` is `true` and only pods whose status is an error state (CrashLoopBackOff, Error, ImagePullBackOff, OOMKilled, Failed, ...) stay in the table

#### Scenario: chips group status words
- **WHEN** pods have the statuses Pending, ContainerCreating, Init:0/2, Succeeded and Completed
- **THEN** the Pending chip matches the first three and the Completed chip matches the last two

### Requirement: Chips combine with OR, and with AND with other filters
Several active chips SHALL combine with OR. The active chips SHALL combine with AND with the typed filter and the namespace scope. With no active chip the chips SHALL NOT filter.

#### Scenario: two chips
- **WHEN** the Failing and Pending chips are active
- **THEN** pods in either group are shown, in the table's current order

#### Scenario: typed filter and chips
- **WHEN** the Running and Pending chips are active and the typed filter is `status:Pending`
- **THEN** only Pending pods are shown; with the Failing chip instead, no pod is shown

### Requirement: Chip state lifecycle
The chip state SHALL be kept per live activity, SHALL survive a resubscribe, refresh or typed filter of that activity, and SHALL be cleared when the user clears the filter (Esc).

#### Scenario: clear
- **WHEN** a chip is active and the user presses Esc in the filter bar
- **THEN** every chip reads `aria-pressed="false"` and all pods are shown again

### Requirement: Chips are client-side only
Chips SHALL NOT change the server subscription, SHALL NOT emit `--field-selector` or `status.phase`, SHALL NOT change the `status:X` column-filter grammar, and SHALL NOT appear in "Copy as kubectl".

#### Scenario: no server effect
- **WHEN** the user toggles chips and copies as kubectl
- **THEN** no new watch subscription is opened and the copied command has no `field-selector`, no `status.phase` and no chip name
