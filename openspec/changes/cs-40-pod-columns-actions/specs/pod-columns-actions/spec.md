# pod-columns-actions — spec delta (CS-40)

## ADDED Requirements

### Requirement: Ports column
The pods table SHALL offer a `ports` column built from `PodRow.ports` (declared ports of the main containers). It SHALL be hideable from the Columns menu, visible by default, resizable, and sortable by the first declared port.

#### Scenario: cell and tooltip
- **WHEN** a pod declares `http 8080/TCP`, `9090/TCP` and `dns 53/UDP`
- **THEN** the cell reads `8080, 9090, 53/UDP` and the tooltip lists `http:8080/TCP`, `9090/TCP`, `dns:53/UDP`, one per line

#### Scenario: no ports
- **WHEN** a pod declares no port
- **THEN** the cell reads `—` and the tooltip reads `No declared ports`

#### Scenario: sort
- **WHEN** the Ports header is sorted ascending or descending
- **THEN** pods are ordered by first declared port and pods without ports are last in both directions; starting another sort clears it

#### Scenario: filter
- **WHEN** the user types `8080` or `http` in the pods filter
- **THEN** pods declaring that port number or port name match; negation keeps pods without ports

### Requirement: Backend port and container mapping
`PodRow` SHALL carry `ports`, `containers` and `defaultContainer` mapped from main containers only, in spec order, capped (32 ports, 16 containers), with every string sanitised and capped, and invalid values dropped without panicking.

#### Scenario: invalid port values
- **WHEN** a container declares port `0`, `-5`, `65536` or protocol `ICMP`
- **THEN** that port is absent from `ports`

#### Scenario: container state
- **WHEN** a main container has no matching status
- **THEN** its state is `unknown`, never `running`

### Requirement: CPU and MEM columns are always present
In a scope that has a usage list, the CPU and MEM columns SHALL render from the first paint with short headers `CPU` / `MEM`. Without metrics the cells read `—`, the header tooltip reads `Requires metrics-server`, and the existing one-time notice still explains why. Multi-namespace subset views have no usage list and show no CPU/MEM columns.

#### Scenario: no metrics-server
- **WHEN** the cluster never served metrics
- **THEN** CPU and MEM columns are shown with dash cells and the header tooltip `Requires metrics-server`

#### Scenario: metrics appear later
- **WHEN** metrics become available
- **THEN** the same columns show values and the header tooltip names the source

### Requirement: Logs column is hideable
The existing per-row Logs control SHALL be the column `logs`, listed in the Columns menu, visible by default, never resizable.

#### Scenario: hide
- **WHEN** the user unchecks Logs in the Columns menu
- **THEN** neither the header nor any per-row Logs button is rendered

### Requirement: Pod row menu
When the pods table is given the pod menu configuration, the row menu SHALL list, in order: Logs, Shell, Port forward, Open, Copy name, Delete. Without that configuration the menu is unchanged.

#### Scenario: logs
- **WHEN** the pod has one main container
- **THEN** Logs is a direct item opening the default container's logs
- **WHEN** it has several
- **THEN** Logs opens a submenu listing every main container with a status dot, the default one labelled `(default)`

#### Scenario: shell
- **WHEN** the cluster is flagged safe
- **THEN** Shell is `aria-disabled`, shows a visible reason, and does nothing
- **WHEN** no container is running
- **THEN** Shell is `aria-disabled` with the reason `No running container`
- **WHEN** several containers run
- **THEN** Shell opens a submenu of the running containers only

#### Scenario: port forward
- **WHEN** the pod declares TCP ports
- **THEN** Port forward lists them; choosing one starts a forward to a free local port (local port 0) through the existing port-forward path; `Forward…` opens the existing dialog; the item stays enabled on a safe cluster
- **WHEN** the pod declares no TCP port
- **THEN** Port forward is omitted

#### Scenario: delete
- **WHEN** the user chooses Delete
- **THEN** the existing RBAC reason and the typed `delete` confirmation apply unchanged

### Requirement: Submenu keyboard and names
Submenus SHALL open with ArrowRight or a click/Enter on the parent, close with ArrowLeft or Escape returning focus to the parent without closing the menu, and keep Up/Down navigation inside their own level. Container and port names SHALL be rendered as text and looked up only by exact test-id equality.

#### Scenario: hostile names
- **WHEN** a container is named `a"],[data-testid]<img src=x>`
- **THEN** it renders as text, no element is injected, and its item is still operable

### Requirement: No new IPC
All actions SHALL use the existing logs, exec-tab and port-forward entry points; no new request shape, command or permission is added.
