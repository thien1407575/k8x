## ADDED Requirements

### Requirement: Filter autocomplete from cached data
The Pods filter bar SHALL offer at most 8 suggestions for the word being typed — column names, flags, namespace names after `-n` / `--namespace` / `ns:`, and label keys and values after `-l` / `--selector` — taken only from data already in the app, and SHALL NOT send any request to produce them. Label keys and values SHALL be suggested only while a label column (`-L` or `--show-labels`) is applied. Only values the filter grammar accepts SHALL be suggested, and suggestions SHALL be shown as plain text.

#### Scenario: Namespace after -n
- **WHEN** the user types `-n ` and a Pods tab for `checkout` is open
- **THEN** `checkout` is suggested and no new watch starts

#### Scenario: Labels not enabled
- **WHEN** the user types `-l ap` and no label column is applied
- **THEN** no label key is suggested

### Requirement: Accessible suggestion list
The filter input SHALL act as a combobox controlling a listbox of suggestions. Arrow Up and Arrow Down SHALL move the highlight, Tab SHALL accept the highlighted suggestion into the input without applying the filter, Esc SHALL close the list before it clears the filter, and Enter SHALL keep applying the typed text after validation.

#### Scenario: Accept with Tab
- **WHEN** the list shows `kube-system` highlighted and the user presses Tab
- **THEN** the input contains `-n kube-system` and the filter is not applied

### Requirement: Namespace argument validated by the command handler
The `workbench.switchNamespace` handler SHALL accept only a DNS-1123 label or the all-namespaces sentinel and SHALL otherwise fail with a fixed message that does not repeat the value. The namespace picker SHALL discard invalid, duplicate or surplus (beyond 6) names from its initial selection.

#### Scenario: Invalid namespace reaches the handler
- **WHEN** the handler receives `Bad_NS` from any source
- **THEN** it returns "invalid namespace", opens no tab and sends no request

### Requirement: Named view shape
A named view SHALL be exactly a name of at most 64 characters, the filter as its route query, and the pods column state as a short canonical parameter string, never the applied filter text. Reading a view SHALL validate every field and fail with a fixed message without echoing input.

#### Scenario: Round trip
- **WHEN** a view is made from a filter with sort and a column state and read back
- **THEN** it yields the same filter and column state
