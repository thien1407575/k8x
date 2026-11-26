# Spec delta — list-frame (CS-44)

## ADDED Requirements

### Requirement: One list frame
Every resource table (generic `ResourceTable`, Pods view) SHALL render its header, namespace chips, bulk slot and non-ready states through `ListFrame`. `ResourceTable` SHALL keep its existing `resource-*` test ids through `testIdPrefix="resource"`.

#### Scenario: ResourceTable states keep their ids
- WHEN a kind is loading, empty, filtered to nothing, or failed
- THEN the frame shows `resource-loading`, `resource-empty`, `resource-no-match` or `resource-error` respectively, and `resource-retry` etc. appear only inside the error state

#### Scenario: forbidden has no actions
- WHEN the list state is `forbidden`
- THEN no Retry or Refresh button is rendered

### Requirement: Friendly title
The list title SHALL be a plural name in the sidebar's PascalCase style (`Deployments`, `ClusterIssuers`), never a GVR. Order: sidebar static label, discovery `Kind` pluralised, capitalised resource name.

#### Scenario: CRD without sidebar label
- WHEN a CRD of kind `ClusterIssuer` is open
- THEN the title is `ClusterIssuers`

### Requirement: Filter placeholder per kind
The filter placeholder SHALL be `Filter <title lower-case>`. The kubectl syntax text SHALL remain available as the input tooltip and an `aria-describedby` description.

### Requirement: Uniform header controls
The header SHALL show, in this order after the filter: Refresh, Columns, Density (Pods only), then kind-specific extras (Wide for generic tables). Pods "Copy kubectl" stays inside the filter group.

### Requirement: Reserved bulk slot
When a table has a checkbox column, the frame SHALL mount a bulk slot (`data-testid="bulk-slot"`, `min-h-8`) at all times. Idle it SHALL show `Select rows for bulk actions`. The `bulk-bar` test id SHALL exist only while rows are selected. The bar row SHALL be one fixed-height line; denied and result lines SHALL render below it.

#### Scenario: no jump
- WHEN the user checks the first row
- THEN the table body does not move vertically

#### Scenario: no checkbox column
- WHEN a kind has no checkbox column (for example ClusterRoles without bulk wiring)
- THEN no bulk slot and no bulk toolbar are rendered

### Requirement: One empty glyph
Display cells with no value SHALL show `—` (U+2014) via `displayCell`. Filter and sort text (`cellText`, `labelsText`) SHALL be unchanged.

### Requirement: One Actions header
A table SHALL render at most one `Actions` column header. In Pods the Logs button and the row menu share that column; with the Logs column hidden and no row menu there is no Actions header.

### Requirement: Pods Warning column
`PodsTable` SHALL show a `Warning` column only when given `warnings`. It SHALL sit after `Restarts`, be hideable, show the newest Warning event reason as text with the message as tooltip (`reason ×N` for N > 1) and `—` when none. Warnings SHALL come from Warning events joined by namespace and `pod/<name>`; a failed events call SHALL NOT surface an error.

### Requirement: Full tab names
Tabs SHALL show the full kind name (`DaemonSets`, not `ds`). `tabTitleParts` SHALL be unchanged.

## Security
Event and cluster text renders as text and `title` attributes only. No new IPC, no storage, no logging.
