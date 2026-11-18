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
