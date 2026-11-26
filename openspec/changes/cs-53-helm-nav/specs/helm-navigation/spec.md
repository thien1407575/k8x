# helm-navigation — spec delta (CS-53)

## ADDED Requirements

### Requirement: Helm is a tab kind
Opening Helm releases SHALL create or activate a tab of kind `helm` in the main zone, like any resource kind; it SHALL NOT replace the main area. Ctrl/Cmd+click and middle-click on the sidebar row SHALL open a new tab.

#### Scenario: open beside other tabs
- **WHEN** Pods is open and the user clicks "Helm releases"
- **THEN** a Helm tab appears beside Pods and Pods stays open and untouched

#### Scenario: tab title
- **WHEN** a Helm tab with release `checkout-api` is active
- **THEN** its title shows `helm` over `checkout-api`; with no release selected, the scope text

### Requirement: Sidebar row parity
The "Helm releases" sidebar row SHALL show a chevron affordance and the same preview / new-tab gestures as other kinds.

#### Scenario: chevron
- **WHEN** the sidebar is expanded
- **THEN** the row has an `aria-hidden` chevron and the label "Helm releases"

### Requirement: Breadcrumb follows the active Helm tab
The breadcrumb SHALL read `namespace ▸ Helm releases` and add the release name when one is selected. It SHALL be empty for a tab pinned to another cluster, and no crumb SHALL name a cluster (DECISIONS #34).

#### Scenario: release selected
- **WHEN** release `checkout-api` is selected in all namespaces
- **THEN** crumbs are `all namespaces`, `Helm releases`, `checkout-api`

### Requirement: Compact empty state
An empty release list SHALL show a title, one hint line and, when scoped to one namespace, a "Show all namespaces" button.

#### Scenario: scoped empty
- **WHEN** namespace `shop` has no releases
- **THEN** "No Helm releases in shop" and the button are shown; the button widens the scope to all namespaces
