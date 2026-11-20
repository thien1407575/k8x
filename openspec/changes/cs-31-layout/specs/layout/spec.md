## ADDED Requirements

### Requirement: Layout persistence keyed by cluster context
The system SHALL persist the workbench layout to a per-user `layout.json` keyed by cluster context (`layouts["<context>"]`), never by window id. It SHALL store only zone visibility, the main-area split, and pinned tabs as `kind`, `namespace`, `target`, `zone` and `group`. It SHALL NOT store routes, filters, selections, session identifiers, activity identifiers or any data read from a cluster. Pinned tabs of the right zone (the Inspector zone) SHALL NOT be stored; other pinned tabs SHALL be restored when a window binds to the same context. Missing or invalid zone visibility in the file SHALL mean visible.

#### Scenario: Pinned tab survives a restart
- **WHEN** the user pins a Pods tab in a window bound to `prod-eu`, quits and starts k8x again
- **THEN** the window bound to `prod-eu` shows that tab in the same zone

#### Scenario: Right-zone (Inspector) pin is not stored
- **WHEN** the user pins a tab in the right sidebar and restarts
- **THEN** that tab is not restored

### Requirement: layout.json is untrusted input
The system SHALL treat `layout.json` as untrusted on every load: it SHALL refuse files above the size cap before parsing, SHALL drop entries with unknown kinds, zones or orientations or with over-long names, SHALL cap the number of layouts and tabs per zone, and SHALL fall back to the default layout (keeping the last good layout when one exists) when the file is not valid or has the wrong shape. A file written by a newer schema version SHALL be treated as read-only and never overwritten. Errors SHALL be static text that does not echo file content.

#### Scenario: Corrupt file
- **WHEN** `layout.json` is not valid JSON at startup
- **THEN** the default layout is shown, a message says the layout file could not be read and how to fix or reset it, and the app keeps working

#### Scenario: Hostile entries
- **WHEN** `layout.json` contains a tab of unknown kind and a tab with a 10 000 character target
- **THEN** those tabs are dropped and the valid tabs are restored

### Requirement: Single writer per layout key
The system SHALL let only the owner window of a cluster context write that context's layout. Pop-out windows, additional windows on the same context and windows with no cluster binding SHALL NOT write. Writes SHALL be debounced to 500 ms on the client and serialised in Rust.

#### Scenario: Pop-out does not overwrite the main layout
- **WHEN** a tab is popped out and the pop-out window changes its own tabs
- **THEN** `layouts["<context>"]` still reflects the owner window

### Requirement: Pop-out and re-dock of data tabs
The system SHALL let the user move a tab that is not a live session (`logs`, `terminal`) into a compact window bound to the same cluster as the source window, and move it back, using commands and the tab menu. The destination cluster SHALL be the binding of the source window, resolved in Rust; the request SHALL carry no cluster identifier or window label. Pop-out windows SHALL show the cluster banner. Live-session tabs SHALL show Pop out disabled with a static reason.

#### Scenario: Pop out a YAML tab
- **WHEN** the user pops out a YAML tab of cluster `prod-eu`
- **THEN** a new window bound to `prod-eu` opens with that tab and the cluster banner, and the tab is gone from the source window

#### Scenario: Live session cannot be popped out
- **WHEN** the active tab is a Logs tab
- **THEN** Pop out is disabled with "Live sessions cannot move between windows yet" and no window opens

#### Scenario: Re-dock with no owner window
- **WHEN** the user re-docks and no other window of that cluster is open
- **THEN** a static error is shown and the pop-out keeps its tab

### Requirement: Split main area
The system SHALL let the main area hold two tab groups separated by one divider (horizontal or vertical) whose position is clamped to 20–80 % and persisted. Unsplitting SHALL merge the second group's tabs after the first group's tabs. Per-zone tab caps SHALL count both groups.

#### Scenario: Split right
- **WHEN** the user runs Split right with a Pods tab active
- **THEN** the main area shows two groups side by side and the next opened tab can be moved to the second group

### Requirement: Layout commands are user-only
The layout commands (`workbench.popOut`, `workbench.redock`, `workbench.splitRight`, `workbench.splitDown`, `workbench.unsplit`, `workbench.reloadLayout`, `workbench.resetLayout`) SHALL be registered with stable IDs, SHALL be refused for the agent source with `agentForbidden`, and SHALL have no `k8x://` deep link.

#### Scenario: Agent tries to pop out a tab
- **WHEN** an agent source invokes `workbench.popOut`
- **THEN** the result is `agentForbidden` before the arguments are read
