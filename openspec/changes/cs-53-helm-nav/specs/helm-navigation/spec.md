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

### Requirement: One Helm tab per scope, retargeted in place
There SHALL be at most one Helm tab per cluster and namespace scope in `main` unless the user asks for a new tab. Opening Helm SHALL find that tab regardless of the release it shows. Selecting a release SHALL change the target of the same tab and SHALL NOT open a tab, move focus or alter history. Helm SHALL NOT be a preview tab kind.

#### Scenario: reopen finds the tab
- **WHEN** the Helm tab for `shop` shows release `checkout-api` and the user clicks "Helm releases" again for `shop`
- **THEN** that tab is activated and no second tab is created

#### Scenario: select a release
- **WHEN** the user selects release `redis` in the Helm tab for `shop`
- **THEN** the tab target becomes `release/shop/redis`, the inspector opens and the tab count is unchanged

#### Scenario: invalid target refused
- **WHEN** a retarget names a release outside the tab's single-namespace scope or an ill-formed target
- **THEN** the tab is unchanged

### Requirement: The tab owns the scope
The Helm scope SHALL be the namespace of the tab (`*` = all namespaces). "Show all namespaces" and the all-namespaces checkbox SHALL re-scope the tab, so the tab title and the breadcrumb always match the list shown.

#### Scenario: narrow drops a foreign release
- **WHEN** the all-namespaces Helm tab shows release `other/api` and the user unchecks "All namespaces" with window namespace `shop`
- **THEN** the tab namespace becomes `shop` and its target becomes the release list

#### Scenario: widen the scope
- **WHEN** the Helm tab for `shop` is widened with "Show all namespaces"
- **THEN** the tab namespace becomes `*`, the list shows all namespaces, the title reads `all namespaces` and the breadcrumb starts with `all namespaces`

### Requirement: Pinned Helm tabs are session-only
A pinned Helm tab SHALL NOT be written to the persisted layout (the layout kind set is closed); it is not restored after a restart.

#### Scenario: snapshot
- **WHEN** a pinned Helm tab and a pinned Resources tab exist and the layout is snapshotted
- **THEN** only the Resources tab is in the snapshot

### Requirement: Rollback and uninstall need a selected release
The commands `helm.release.rollback` and `helm.release.uninstall` SHALL NOT act and SHALL report the reason "Select a release first" (result `unavailable`, the Helm list tab opened or activated) unless the active tab is a Helm tab with a release selected. They SHALL NOT act on their own; the typed-`delete` confirm (#40) and the safe-cluster rule (#55) stay.

#### Scenario: no release selected
- **WHEN** the active tab is Pods, or a Helm tab showing the list
- **THEN** both commands return `unavailable` with "Select a release first", nothing is rolled back or uninstalled, and the Helm list tab is active

### Requirement: Sidebar row parity
The "Helm releases" sidebar row SHALL show a chevron affordance and the same new-tab gestures as other kinds (a plain click opens or activates the scope's Helm tab; it is not a preview tab).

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
