## ADDED Requirements

### Requirement: Group colours in the sidebar
The system SHALL colour every resource kind by its sidebar group, using exactly 7 colours for the 7 sidebar groups (Cluster, Workloads, Config, Network, Storage, Access Control, Custom Resources). Every sidebar item SHALL show a decorative dot in its group colour; the label text SHALL remain and colour SHALL NOT be the only means of telling kinds apart. Custom resources and CRDs SHALL use the Custom Resources colour.

#### Scenario: Same group, same colour
- **WHEN** the sidebar lists Pods and Deployments
- **THEN** both dots use the Workloads colour, and Services use the different Network colour

#### Scenario: Custom resource
- **WHEN** the cluster serves `cert-manager.io` resources
- **THEN** their dots use the Custom Resources colour

### Requirement: Palette legibility
Each default group colour and the neutral tool colour SHALL meet WCAG 2.2 AA text contrast (4.5:1) on all four surface tokens in both the dark and the light theme, and the 8 colours SHALL be pairwise distinct within a theme.

#### Scenario: Both themes
- **WHEN** the theme switches between k8x-dark and k8x-light
- **THEN** every default group colour keeps at least 4.5:1 contrast against bg, bg2, panel and panel2

### Requirement: Two-line tab title
Each tab SHALL show two lines: the object (or namespace for list tabs) name as the main line, and the kind as a small line above it, abbreviated with its short name where one exists (`deploy`, `svc`, `cm`, `sec`, `pvc`) or truncated to 8 characters with an ellipsis otherwise. The kind line SHALL use the colour of the kind's sidebar group; the active tab SHALL additionally show an accent bar in that colour. The full title SHALL stay available as tooltip and accessible name. Names SHALL render as text only.

#### Scenario: Deployment inspector
- **WHEN** an Inspector tab for Deployment `api` is open
- **THEN** its kind line reads `deploy` in the Workloads colour above the main line `api`

#### Scenario: Custom kind
- **WHEN** a tab shows a `certificates.cert-manager.io` object
- **THEN** the kind line reads `certifi…` in the Custom Resources colour

#### Scenario: Logs of a pod
- **WHEN** a logs tab for pod `api-1` is open
- **THEN** it reads `logs` above `api-1` in the Workloads colour

### Requirement: Non-resource tabs
Tool tabs that are not a resource (terminal, settings, overview, sessions, topology) SHALL use one neutral colour that is not any group colour.

#### Scenario: Terminal
- **WHEN** a terminal tab is open
- **THEN** it uses the neutral colour

### Requirement: User-editable group palette
The system SHALL provide a setting `workbench.groupColors` holding optional per-group colour overrides keyed by the 7 group ids, each a `#rrggbb` hex value. An absent group SHALL use the theme default; one override SHALL apply to both themes. Unknown keys and any value that is not `#rrggbb` SHALL be rejected on write; an invalid value in the settings file SHALL be ignored with a warning that does not echo it. Only validated values SHALL ever be applied to the UI.

#### Scenario: Override a group
- **WHEN** the user sets the Network colour to `#aabbcc` in Settings > Tab colors
- **THEN** the sidebar dots and tab kind lines of Network kinds use `#aabbcc` in both themes, in every window

#### Scenario: Reset a group
- **WHEN** the user resets the Network colour
- **THEN** Network kinds use the theme default again and the override is removed from the settings file

#### Scenario: Hostile file value
- **WHEN** settings.json contains `"workbench.groupColors": {"network": "red;background:url(x)"}`
- **THEN** the key falls back to no overrides, a warning without the value is shown, and nothing from the value reaches any style

#### Scenario: Read-only settings
- **WHEN** the settings store is read-only
- **THEN** every colour input and reset button in Tab colors is disabled

### Requirement: Terminal button
The system SHALL provide a Terminal button in the titlebar and a command `workbench.newTerminal` that open a NEW terminal session in the bottom panel on every activation, bound to the window's cluster context. The button and command SHALL be unavailable while no cluster is connected and SHALL NOT be invocable by an agent.

#### Scenario: Second terminal
- **WHEN** a terminal is already open and the user activates the Terminal button
- **THEN** a second terminal tab opens in the bottom panel, which is shown if it was hidden

#### Scenario: No cluster
- **WHEN** the window has no connected cluster
- **THEN** the Terminal button is disabled

#### Scenario: Agent
- **WHEN** an agent requests `workbench.newTerminal`
- **THEN** the request is refused

### Requirement: Preview and pinned tabs
Tabs SHALL be either preview or pinned. A preview tab (unpinned, non-session) SHALL show its name in italics, at most one preview tab SHALL exist per zone, and opening another resource from the sidebar SHALL replace it in place. Pinning a tab SHALL keep it: the next open creates a new preview tab, and opening the same resource that a pinned tab shows SHALL open a second tab. Ctrl/Cmd+click or middle-click on a sidebar item and Duplicate in the tab context menu SHALL always open a new tab. Pinned main-zone tabs SHALL survive the tab cap, Close all and an app restart. Preview state SHALL NOT be conveyed by italics alone (accessible name and data attribute).

#### Scenario: Preview replaced
- **WHEN** the preview tab shows Pods and the user clicks Deployments in the sidebar
- **THEN** the same tab now shows Deployments and no tab is added

#### Scenario: Pin and open again
- **WHEN** the user pins the Pods tab and clicks Pods in the sidebar again
- **THEN** a second Pods tab opens as the preview tab

#### Scenario: Session tabs
- **WHEN** a logs or terminal tab is open and a resource is opened from the sidebar
- **THEN** the session tab is never replaced

### Requirement: Inspector keeps only pinned tabs
The Inspector SHALL open an object in a single preview tab (italic name); opening another object SHALL replace it; pinning SHALL keep it and the next object SHALL open in a new preview tab. Re-opening an object that already has an Inspector tab SHALL switch to that tab. Row click, `d`, Enter and the "Open inspector" command SHALL follow the same rule. Close and the context menu SHALL match the main tabs. Inspector pin state SHALL NOT be persisted across restarts.

#### Scenario: Browse rows
- **WHEN** the user clicks pod A then pod B without pinning
- **THEN** the Inspector shows one tab, now for pod B

#### Scenario: Pin then browse
- **WHEN** the user pins pod A and clicks pod B
- **THEN** the Inspector shows a pinned tab A and a preview tab B

#### Scenario: Reopen
- **WHEN** the user clicks pod A, which already has a tab
- **THEN** that tab is selected and none is added

#### Scenario: Restart
- **WHEN** the app restarts
- **THEN** the Inspector has no tabs, while pinned main tabs are restored

### Requirement: Panel pin and auto-hide settings
Each of the three panels (Resources, Terminal/Logs, Inspector) SHALL offer Pin and Hide. A pinned panel docks; hide collapses it to a rail. An unpinned panel SHALL auto-hide behind a rail, appear over the content on rail hover (about 150 ms) and hide after the pointer leaves (about 400 ms), on Esc, outside click or item selection, but NEVER while focus is inside it. Hiding SHALL NOT stop a shell or log stream. Pin state SHALL be stored in `workbench.sideBar.pinned`, `workbench.panel.pinned` and `workbench.auxBar.pinned` (strict booleans, default `true`, shared by all windows); any non-boolean value SHALL be rejected on write and ignored with a warning that does not echo it in the file.

#### Scenario: Unpin the Inspector
- **WHEN** the user unpins the Inspector
- **THEN** it collapses to a rail, the setting `workbench.auxBar.pinned` becomes `false` in every window, and hovering the rail shows it over the content

#### Scenario: Typing in a terminal
- **WHEN** the unpinned bottom panel is open and focus is in the terminal
- **THEN** moving the pointer away does not hide it

#### Scenario: Bad value
- **WHEN** settings.json contains `"workbench.panel.pinned": "yes"`
- **THEN** the key falls back to `true` and a warning without the value is shown
