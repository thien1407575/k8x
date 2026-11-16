## ADDED Requirements

### Requirement: Resource sidebar
While a cluster is connected the system SHALL show a left sidebar listing the resource kinds the cluster serves, grouped as Cluster, Workloads, Config, Network, Storage, Access Control and Custom Resources (one nested group per non-built-in API group). The sidebar SHALL be collapsible to a rail, operable by keyboard as a tree (arrow keys, Home/End, Enter/Space), and SHALL highlight the kind of the active tab. Labels SHALL render as text only.

#### Scenario: Open a kind
- **WHEN** the user clicks Deployments in the sidebar on `prod-eu-west` (namespace `checkout`)
- **THEN** a Resources tab for `apps/v1/deployments` in `checkout` opens or is focused (no second tab), and the item is marked as current

#### Scenario: Cluster-scoped kind
- **WHEN** the user opens Nodes
- **THEN** the tab is pinned to all namespaces and no namespace argument is sent in the command

#### Scenario: Only served kinds
- **WHEN** the cluster does not serve DaemonSets
- **THEN** the sidebar has no DaemonSets item and no empty group

#### Scenario: Navigation never changes cluster
- **WHEN** any sidebar item is activated
- **THEN** the dispatched command carries no cluster or context argument, and the window context is unchanged

### Requirement: Open the details panel from a row
A single click on a row of the Pods table or of any resource table SHALL select the row and open (or retarget) the details panel in the right zone; the table SHALL stay visible and usable. Arrow keys SHALL only move the selection (retargeting an already open panel after a short debounce); Enter SHALL open the panel; existing letter keys SHALL keep working. Clicking a row action button SHALL NOT open the panel.

#### Scenario: Click opens
- **WHEN** the user clicks a Deployment row
- **THEN** the selected row is highlighted and an Inspector tab for that object is open in the right zone

#### Scenario: Keyboard
- **WHEN** the user presses ArrowDown twice and then Enter
- **THEN** only the second row's panel opens

### Requirement: Inspector for any kind
The details panel SHALL work for every kind the table can list, including cluster-scoped kinds: header with kind and name, a toolbar (including Delete for namespaced kinds and YAML), the row overview, and the object manifest (read-only, Secret values masked, never revealed). All values SHALL render as text. A different object SHALL remount the panel without carrying state over.

#### Scenario: Cluster-scoped object
- **WHEN** the user opens a Node
- **THEN** the panel loads the Node's manifest with no namespace and offers no Delete

#### Scenario: Secret
- **WHEN** the user opens a Secret
- **THEN** the panel states that Secret values are hidden and shows only masked values

### Requirement: Demo fixtures for the web build
In fixture mode (never inside a real desktop build) the system SHALL serve deterministic fake data for every CS-21 screen: discovery across core, apps, batch, networking, rbac, storage and one custom group; tables, manifests and events for each demo kind; Secrets masked exactly as the backend masks them; no real hosts, addresses or credentials.

#### Scenario: Demo coverage
- **WHEN** the web build runs in fixture mode
- **THEN** every sidebar item opens a table with rows in at least two namespaces (or cluster-scoped rows) and every row opens a manifest
