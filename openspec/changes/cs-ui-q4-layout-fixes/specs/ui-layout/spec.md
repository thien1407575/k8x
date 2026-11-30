## ADDED Requirements

### Requirement: The title bar never overlaps or wraps
The title bar SHALL keep its left cell inside the flexible column and clip it, SHALL keep every right-hand control on one line, and SHALL shorten only the breadcrumb (with the full text available as a tooltip) when space runs out. A disabled namespace scope control SHALL show a one-line label; its reason SHALL stay available as a tooltip and to screen readers. The context name SHALL be shown once in the title bar area.

#### Scenario: Long breadcrumb
- **WHEN** the breadcrumb is longer than the left cell at 1280x800
- **THEN** its crumbs end with an ellipsis, each crumb exposes its full text, and no right-hand control moves or wraps

#### Scenario: Cluster-scoped list
- **WHEN** the active tab is Nodes
- **THEN** the namespace control reads `Namespace · n/a · cluster-scoped` on one line and the reason is not visible text

### Requirement: The namespace menu stays inside the window
The namespace scope menu SHALL be anchored to the right edge of its trigger and bounded by the viewport width, and SHALL NOT make the page scroll horizontally.

#### Scenario: Open menu
- **WHEN** the user opens the menu from the right-aligned control
- **THEN** it extends leftwards and the document has no horizontal scroll offset

### Requirement: Namespace scope survives cluster-scoped lists
The window SHALL keep its last namespace scope (a name or All namespaces) while the user opens cluster-scoped lists, and the next namespaced list SHALL open with that scope. The remembered scope SHALL belong to the bound cluster and SHALL be discarded on a cluster change. With no namespaced list opened yet, the context default namespace SHALL apply.

#### Scenario: All namespaces then Nodes
- **WHEN** the user scopes Deployments to All namespaces, opens Nodes, then opens StatefulSets
- **THEN** StatefulSets opens in All namespaces

#### Scenario: Nothing opened yet
- **WHEN** the user opens Nodes first and then StatefulSets
- **THEN** StatefulSets opens in the context default namespace

### Requirement: Lists fit their frame and look alike
A list frame SHALL be able to shrink inside its container; a table SHALL scroll inside its own scroll area and SHALL be as wide as its content; the filter and controls group SHALL sit on one aligned row under the title unless the frame is wide. Every list SHALL show Name before Namespace; Namespace values SHALL NOT wrap; rows SHALL have one height.

#### Scenario: Inspector open
- **WHEN** the Inspector narrows the Pods frame
- **THEN** the table scrolls inside its area with a sticky header and the filter row is a single aligned row

#### Scenario: Two-column list
- **WHEN** Namespaces is shown with Name and Status only
- **THEN** the columns are content-sized, not stretched over the frame

### Requirement: Empty and unavailable values use one glyph
A missing value, a kubectl placeholder (`<none>`, `<unset>`) and an unavailable metric SHALL render the empty glyph; the reason for an unavailable metric SHALL be a tooltip and screen-reader text, not a visible sentence. Sorting and filtering SHALL keep using the kubectl text.

#### Scenario: Metrics unavailable
- **WHEN** metrics-server is not installed
- **THEN** Node CPU and MEM cells show the glyph with the reason in the tooltip

### Requirement: The Inspector shows readable times and wording
The Inspector SHALL show creation and condition times as an age with the exact instant as a tooltip, SHALL show container readiness as `Ready` or `Not ready`, SHALL title the manifest section on the YAML tab `YAML`, and SHALL size the Topology canvas to the drawn nodes. This requirement changes labels and layout only and SHALL NOT change the manifest loader, masking or any redaction path.

#### Scenario: Lone topology root
- **WHEN** an object has no related objects
- **THEN** the canvas is one node wide and has no scrollbar

### Requirement: Scrollbars are thin and arrow-free; sidebar marks stay legible
Scrollbars SHALL be thin and SHALL NOT show arrow buttons in either theme. Sidebar group dots SHALL be 8px. Long custom-resource group names SHALL wrap. Status chip counts SHALL NOT be dimmed.

#### Scenario: Dark theme sidebar
- **WHEN** the sidebar shows Storage kinds in the dark theme
- **THEN** each kind has an 8px dot in the storage group colour
