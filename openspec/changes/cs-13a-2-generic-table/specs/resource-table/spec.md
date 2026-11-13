## ADDED Requirements

### Requirement: Generic resource table for any listable kind
The system SHALL render a `resources` tab (target = GVR key) as a table of the kind's objects fetched through the server-side Table API, built-in and CRD alike, using the columns the API server returns. Only priority-0 columns SHALL be shown by default; a Wide toggle (or `-o wide` in the filter) SHALL show every column. A `Namespace` column SHALL be shown first only for a namespaced kind listed across all namespaces; cluster-scoped kinds SHALL never show it. Every string from the cluster (column names, descriptions, cells, object names) SHALL be rendered as text only.

#### Scenario: Open deployments from the palette
- **WHEN** the user runs `:deploy` while connected with default namespace `checkout`
- **THEN** a `resources` tab shows the Deployments of `checkout` with the server's priority-0 columns and the scope `namespace: checkout`

#### Scenario: Cluster-scoped kind
- **WHEN** the user opens `nodes`
- **THEN** the table shows the scope `cluster-scoped` and no `Namespace` column

#### Scenario: Invalid target
- **WHEN** a `resources` tab has a target that is not a valid GVR key
- **THEN** the tab shows "Invalid resource type" and no request is sent

### Requirement: Paging with a large-list gate
The system SHALL request pages of at most 500 rows with at most one request in flight per table, SHALL follow continue tokens automatically until 2 000 rows are loaded, and SHALL then offer "Load more", which loads exactly one more page. Responses that belong to an earlier load (before a refresh or a filter change) SHALL be discarded. The table SHALL be virtualized.

#### Scenario: Large list
- **WHEN** a namespace holds 2 500 objects of the kind
- **THEN** 2 000 rows load automatically, "Showing 2000 rows — about 500 more" is shown, and one "Load more" click loads the remaining 500

#### Scenario: Continue token expired
- **WHEN** a later page fails with 410 Expired
- **THEN** the loaded rows stay visible with "The list changed while loading more rows" and a Reload action that restarts from the first page

### Requirement: Filter on the generic table
The `/` filter SHALL accept the same grammar as the pods table. `-n`/`-A`, `-l` and `--field-selector` SHALL be sent to the API server; text, regex and column terms SHALL filter loaded rows locally over the name, namespace and visible cells. For non built-in API groups, field selectors other than `metadata.name` and `metadata.namespace`, numeric comparisons on columns other than `age`, and `--sort-by` paths other than `.metadata.name`, `.metadata.namespace` and `.metadata.creationTimestamp` SHALL be rejected with a message and no request. A column term naming a column the table does not have SHALL be called out.

#### Scenario: Unsupported CRD field selector
- **WHEN** the user filters a CRD table with `--field-selector spec.secretName=x`
- **THEN** an error explains that only metadata.name and metadata.namespace are supported and no request is sent

#### Scenario: Selector rejected by the server
- **WHEN** the API server rejects a label selector with 400
- **THEN** the sanitized reason and hint appear under the filter input

### Requirement: Generic table states
The table SHALL show a loading skeleton before the first page, an empty state naming the resource and namespace, a "no rows match the filter" state, a forbidden state naming the resource that cannot be listed with the server hint and a Retry action, a "resource type not found" state with a "Refresh resource list" action that refreshes discovery once and reloads, truncation notices for rows and columns, and an "updated Xs ago" freshness label with a Refresh action (also `r`). A tab pinned to another cluster than the window's SHALL show the stale state and SHALL NOT send requests.

#### Scenario: Forbidden
- **WHEN** listing the kind returns 403
- **THEN** the table shows "Forbidden — cannot list <resource>" with the server hint and a Retry action

#### Scenario: Stale tab
- **WHEN** the window switches to another context while a `resources` tab of the previous context exists
- **THEN** focusing that tab shows the stale panel and no table request is sent for it
