## ADDED Requirements

### Requirement: Kind colours in the sidebar
The system SHALL give every resource kind in the sidebar a colour marker (a decorative dot) taken from a fixed theme palette. The headline kinds Pod, Deployment, Service, ConfigMap and Secret SHALL have pairwise distinct colours; closely related kinds MAY share their owner's colour; custom resources SHALL be coloured by their API group from a reserved set that built-in kinds never use. The label text SHALL remain; colour SHALL NOT be the only means of telling kinds apart.

#### Scenario: Distinct headline kinds
- **WHEN** the sidebar lists Pods, Deployments, Services, ConfigMaps and Secrets
- **THEN** their dots have five different colours and each row still shows its text label

#### Scenario: Custom resource
- **WHEN** the cluster serves `cert-manager.io` resources
- **THEN** all kinds of that group share one colour from the custom set, different from every built-in family

### Requirement: Palette legibility
Every kind colour SHALL meet WCAG 2.2 AA text contrast (4.5:1) on all four surface tokens in both the dark and the light theme, and the 16 resource colours SHALL be pairwise distinct within a theme.

#### Scenario: Both themes
- **WHEN** the theme switches between k8x-dark and k8x-light
- **THEN** every kind colour keeps at least 4.5:1 contrast against bg, bg2, panel and panel2

### Requirement: Two-line tab title
Each tab SHALL show two lines: the object (or namespace for list tabs) name as the main line, and the kind as a small line above it, abbreviated with its kubectl short name where one exists (`deploy`, `svc`, `cm`, `sec`, `pvc`) or truncated to 8 characters with an ellipsis otherwise. The kind line SHALL use the kind's colour; the active tab SHALL additionally show an accent bar in that colour. The full title SHALL stay available as tooltip and accessible name. Names SHALL render as text only.

#### Scenario: Deployment inspector
- **WHEN** an Inspector tab for Deployment `api` is open
- **THEN** its kind line reads `deploy` in the Deployment colour above the main line `api`

#### Scenario: Long name
- **WHEN** an object name is longer than the tab width
- **THEN** the main line is truncated visually and the tooltip shows the full title

#### Scenario: Custom kind
- **WHEN** a tab shows a `certificates.cert-manager.io` object
- **THEN** the kind line reads `certifi…` in that API group's colour

### Requirement: Non-resource tabs
Tabs that are not a resource (logs, terminal, settings, overview, sessions, topology, yaml, diff) SHALL use one neutral colour and a short fixed kind line (`logs`, `term`, `app`, ...), so they are never mistaken for a resource kind.

#### Scenario: Terminal and logs
- **WHEN** a terminal tab and a logs tab for pod `api-1` are open
- **THEN** both use the neutral colour; the logs tab reads `logs` above `api-1`
