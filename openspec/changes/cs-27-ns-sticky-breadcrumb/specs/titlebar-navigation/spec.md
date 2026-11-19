## ADDED Requirements

### Requirement: The window keeps its namespace across resource types
The system SHALL keep a current namespace per window: the namespace of the most recently active namespaced list tab (Pods, or a Resources tab of a namespaced kind) of the window's bound cluster, including all-namespaces. Opening a namespaced list from the sidebar, the palette or a command without an explicit namespace SHALL use it. The context's default namespace SHALL be used only when no namespaced list tab exists. Cluster-scoped list tabs and non-list tabs (inspector, logs, terminal, settings) SHALL NOT change it.

#### Scenario: Switch resource type
- **WHEN** Deployments is open in `kube-system` and the user clicks StatefulSets in the sidebar
- **THEN** StatefulSets opens in `kube-system`

#### Scenario: Through a cluster-scoped list
- **WHEN** Pods is open in `kube-system`, then Nodes, then the user clicks Deployments
- **THEN** Deployments opens in `kube-system`

#### Scenario: All namespaces
- **WHEN** Deployments is open for all namespaces and the user clicks StatefulSets
- **THEN** StatefulSets opens for all namespaces

#### Scenario: Nothing opened yet
- **WHEN** no namespaced list tab exists in the window
- **THEN** the context's default namespace is used

### Requirement: The cluster is shown once in the titlebar
The titlebar SHALL show the bound cluster name only in the cluster banner. The breadcrumb SHALL start at the namespace. While a cluster is bound the banner SHALL be a button (`Change cluster: <name>`) that opens the context picker (`workbench.switchContext`, source `menu`); "No cluster" SHALL be plain text. Names SHALL be rendered as text only.

#### Scenario: Single cluster name
- **WHEN** a cluster is bound and a Pods tab is active
- **THEN** the titlebar contains the cluster name once and the breadcrumb is `namespace > pods`

#### Scenario: Change cluster from the banner
- **WHEN** the user activates the cluster banner
- **THEN** the context picker (`:ctx `) opens and no cluster is switched until the user picks one
