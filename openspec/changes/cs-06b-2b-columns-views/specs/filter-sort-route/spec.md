## ADDED Requirements

### Requirement: Merged subset memory bound counts staged rows
The namespace-subset view SHALL count every row a namespace watch holds in memory (committed rows plus rows of an open resync) against the merged hard cap of 50 000, also after "Load anyway"; it SHALL apply the 2000-pod large-list threshold to the projected merged set (the open resync of a namespace instead of its committed rows); and once the merged view is too large it SHALL keep no pod rows of the subset in memory and ignore late updates of the closed watches, keeping the warning count unchanged.

#### Scenario: Staged rows trip the hard cap
- **WHEN** after "Load anyway" the namespaces of a subset have staged more than 50 000 rows in total before any resync completed
- **THEN** the large-list warning is shown and every subset watch is closed

#### Scenario: Resubscribe does not double count
- **WHEN** a subset of 2 × 900 pods resubscribes (e.g. `-L` toggled) and both namespaces re-stage their 900 pods next to the stale rows
- **THEN** no large-list warning is shown

#### Scenario: Late updates after the warning
- **WHEN** a closed namespace watch still delivers rows after the merged warning
- **THEN** no row is rendered or kept and the warning count does not change

### Requirement: Pending watch closes are awaited
A new watch run SHALL NOT request any pods watch while closes started outside a run (closing the live tab, the merged large-list warning, unmount) are still pending.

#### Scenario: Load anyway after the merged warning
- **WHEN** the user clicks "Load anyway" while the closes of the subset watches are still pending
- **THEN** no namespace watch is requested until every close completed

### Requirement: Descending sort and sort by header click
The filter grammar SHALL accept `--sort-by=-<path>` (k8x-only) as a descending sort of a whitelisted path, keeping empty cells last and ties ordered by namespace and name ascending; clicking a sortable header (Name, Namespace, Restarts, Node, IP, Age) SHALL cycle that column through ascending, descending and no sort by rewriting the applied filter to its canonical text, locally and without resubscribing; Copy as kubectl SHALL refuse a descending sort.

#### Scenario: Header click cycle
- **WHEN** the user clicks the Restarts header twice
- **THEN** the rows are sorted by restarts ascending, then descending, the filter text reads `--sort-by=-.status.containerStatuses[0].restartCount`, the header announces the direction, and no watch is reopened

#### Scenario: Copy a descending filter
- **WHEN** the applied filter sorts descending and the user clicks Copy as kubectl
- **THEN** an error explains that kubectl cannot sort descending and nothing is copied

### Requirement: Route carries label display flags and descending sorts
The pods route codec SHALL encode `-L` keys as `L` and `--show-labels` as `sl=1` and a descending sort as `sort=-<path>`, SHALL round-trip them, SHALL reject any other `sl` value, and SHALL reject a `q` parameter that contains label display flags.

#### Scenario: Smuggled label flag
- **WHEN** a route's `q` parameter contains `--show-labels`
- **THEN** decoding fails with the local-terms-only error

### Requirement: Per-tab filter route and history
Every pods tab SHALL remember its applied filter as a route query (never the raw filter text) and SHALL re-apply it, with the large-list gate in force, whenever the tab becomes live again (history navigation, focus, resume); a tab that never had a filter SHALL start empty.

#### Scenario: Back to a filtered tab
- **WHEN** the user filters tab A with `-l app=web`, opens tab B and presses Alt+←
- **THEN** tab A is live again with `-l app=web` applied and shown in the filter bar, and tab B had started with an empty filter

#### Scenario: Pasted credentials are not remembered
- **WHEN** the user pastes `kubectl get pods -n web --token=…`, leaves the tab and comes back
- **THEN** the filter bar shows `-n web` and the token value appears nowhere

### Requirement: Pods deep link
The `view.showWorkloads` command SHALL accept an optional `route` argument (at most 8192 characters, no control characters), SHALL decode it with every filter check before changing any state, SHALL open or reuse the Pods tab and apply the decoded filter (re-applying it in place when that tab is already live), and SHALL never lift the large-list gate, connect, or change cluster.

#### Scenario: Deep link with a filter
- **WHEN** an agent dispatches `view.showWorkloads` with namespace `web` and route `l=app%3Dweb&sort=-.metadata.name`
- **THEN** a `Pods · web` tab is live with `-l app=web --sort-by=-.metadata.name` applied

#### Scenario: Invalid deep link
- **WHEN** the route contains an invalid namespace, a smuggled flag in `q`, or an invalid `sl`
- **THEN** the command fails with the decoder's message and no tab or watch changes
