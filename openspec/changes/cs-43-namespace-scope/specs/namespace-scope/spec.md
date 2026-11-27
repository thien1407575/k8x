# namespace-scope — spec delta (CS-43)

## ADDED Requirements

### Requirement: R-43-1 One control for every namespaced kind
The title bar SHALL show one **Namespace** scope control. It SHALL be enabled whenever the focused tab is a namespaced list tab (Pods or a namespaced resource kind), and SHALL not depend on the Pods tab being open.

#### Scenario: Deployments tab
- GIVEN the focused tab is a Deployments list
- THEN the control is enabled and its label is the tab's namespace

### Requirement: R-43-2 All namespaces and a full list before typing
The control SHALL offer `All namespaces` as the first option, then every known namespace, with a filter box. Opening it with an empty filter SHALL show the full list; typing narrows it (case-insensitive substring). A valid typed name that is not listed SHALL be offered as `Use namespace <name>`.

#### Scenario: Empty filter
- GIVEN the cluster has 4 namespaces
- WHEN the popover opens
- THEN `All namespaces` and all 4 names are listed without typing

### Requirement: R-43-3 In place, never a new tab
Choosing a namespace SHALL change the pin of the focused namespaced list tab (`setNamespace`). It SHALL NOT open a tab. If another tab already has that pin, the existing tab is focused and the current unpinned tab is closed; a pinned current tab is left unchanged.

#### Scenario: Choose payments
- GIVEN one Deployments tab pinned to `checkout`
- WHEN the user chooses `payments`
- THEN there is still one tab, pinned to `payments`, and its list reloads for `payments`

### Requirement: R-43-4 Cluster-scoped kinds
On a cluster-scoped list tab, or an inspector of a cluster-scoped object, the control SHALL be disabled (`aria-disabled`), show `n/a · cluster-scoped`, and give the reason `<Kinds> are cluster-scoped, so the namespace scope does not apply.` as tooltip and visible text. A cluster-scoped list tab SHALL open pinned to `*` (one tab per window) and its tab label SHALL show the kind, not a namespace.

#### Scenario: Nodes
- GIVEN the focused tab is Nodes
- THEN the control is disabled with the reason and the tab label reads `Nodes`

### Requirement: R-43-5 Header and count match the data
A list header SHALL show the kind, the scope derived from the tab's pin (`all namespaces`, the namespace, or `cluster-scoped`), and a count equal to the rows displayed.

### Requirement: R-43-6 No contradicting filter scope
Retargeting SHALL remove any `-n` / `-A` scope from the tab's stored filter route and keep selectors, sort, output and terms.

### Requirement: R-43-7 Persist per window, never per agent
The scope SHALL be the pin of the window's most recent namespaced list tab and SHALL persist through the existing per-context layout, with no new persisted key. It SHALL NOT be keyed by agent or session. `workbench.switchNamespace` SHALL NOT carry a cluster or context (DECISIONS #34).

### Requirement: R-43-8 Palette
`:ns` SHALL list `All namespaces` and the namespaces before any typing (already true), and choosing one SHALL retarget in place.

### Requirement: R-43-9 Accessibility
The control is keyboard operable (Arrow, Enter, Esc), has a visible focus ring, the listbox exposes `aria-selected`, and names are rendered as text only.
