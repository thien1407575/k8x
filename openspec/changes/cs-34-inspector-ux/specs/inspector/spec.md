## ADDED Requirements

### Requirement: One inspector frame
The Pod inspector and the object inspector (Service, ConfigMap, Secret) SHALL share one frame: a header (icon, name, copy name, refresh, overflow menu, close; then namespace and kind chips, age and at most three primary actions), a summary strip, a sticky section jump bar, and sections whose headings are buttons with `aria-expanded`.

#### Scenario: Section heading toggles
- **WHEN** the user activates a section heading
- **THEN** the section body is shown or hidden and `aria-expanded` follows; a closed section renders no body

#### Scenario: Jump bar
- **WHEN** the user activates a section in the jump bar (`nav` labelled "Sections")
- **THEN** that section opens and scrolls into view and the jump bar marks it with `aria-current="location"`; the jump bar is one tab stop with Arrow, Home and End keys

#### Scenario: Close
- **WHEN** the user presses Close or Esc in the panel
- **THEN** an open menu closes first; otherwise the panel closes

#### Scenario: Default open sections
- **WHEN** a Pod inspector opens for the first time
- **THEN** the primary section, Events, Metadata and Environment are open; Usage, Pod spec, Connection and Raw JSON are closed; Conditions is closed unless a condition is False

### Requirement: Deleted state
When a reload of an inspected object returns NotFound after a successful load, the inspector SHALL show a banner "`<name>` was deleted. Last seen HH:MM:SS." with `role=status`, keep the last snapshot dimmed and inert, and disable actions. Secret data SHALL be dropped and every revealed value re-masked.

#### Scenario: Object deleted while open
- **WHEN** the Refresh after a successful load returns 404
- **THEN** the banner is shown, the snapshot is dimmed and actions are disabled

#### Scenario: Secret deleted while revealed
- **WHEN** a Secret with a revealed key is deleted
- **THEN** no Secret key or value remains in the panel

#### Scenario: First load 404
- **WHEN** the first load returns 404
- **THEN** the error state is shown, not the deleted state

### Requirement: Resizable inspector
The inspector panel SHALL be resizable between 320 and 640 px (default 400) by a vertical separator that supports the mouse, arrow keys (16 px steps) and double-click to reset. The width SHALL be written to settings once per gesture, not per frame.

#### Scenario: Keyboard resize
- **WHEN** the separator has focus and the user presses ArrowLeft
- **THEN** the panel grows by 16 px up to 640

#### Scenario: Reset
- **WHEN** the user double-clicks the separator
- **THEN** the width returns to 400

### Requirement: Pod environment with resolved values
The Pod inspector SHALL show each container's effective environment variables, with their source, in kubelet precedence order (envFrom, then env; a later definition replaces an earlier one). ConfigMap values and supported downward fields SHALL be resolved. Secret values SHALL be masked with length only and revealed only through the existing audited per-key reveal. Literal values of sensitive names and the last-applied annotation SHALL be redacted. Missing and forbidden references SHALL be shown as such per row.

#### Scenario: Secret reference
- **WHEN** a variable comes from `secretKeyRef`
- **THEN** the payload contains only the byte length and binary flag, and the row offers Reveal

#### Scenario: Sensitive literal
- **WHEN** a literal variable is named like a credential
- **THEN** its value is redacted in the payload

#### Scenario: Forbidden object
- **WHEN** reading a referenced Secret is refused
- **THEN** that row shows "No permission" and the other rows still resolve

#### Scenario: Mounted as files
- **WHEN** a container mounts a ConfigMap or Secret volume
- **THEN** the mount path, object and read-only flag are listed under "Mounted as files"

### Requirement: Per-container Logs and Shell
Each Pod container card SHALL offer Logs and Shell for that container. Shell SHALL be disabled with the reason "Container is not running" for init containers and containers that are not running.

#### Scenario: Container logs
- **WHEN** the user presses Logs on container B of a pod whose logs tab is open on container A
- **THEN** the existing logs tab is focused and switches to container B

#### Scenario: Shell on a stopped container
- **WHEN** a container is not running
- **THEN** its Shell button is `aria-disabled` and shows "Container is not running"

### Requirement: Service endpoints
The Service inspector SHALL list endpoints from EndpointSlices with address, readiness, pod and node, merged across slices, deduplicated by address and capped. A refused list SHALL be shown as "No permission", never as "No endpoints". When the setting is off, no request SHALL be made.

#### Scenario: Endpoints listed
- **WHEN** the Service has two ready and one not-ready endpoint
- **THEN** three rows are shown with their readiness

#### Scenario: No endpoints
- **WHEN** the list is empty
- **THEN** the section shows "No endpoints. Check that the selector matches running pods."

#### Scenario: Setting off
- **WHEN** `inspector.serviceEndpoints` is false
- **THEN** the Endpoints section is absent and no EndpointSlice request is sent

### Requirement: Inspector settings
Settings SHALL have an Inspector group with seven keys: `inspector.podLayout` (sections|tabs, default sections), `inspector.rememberCollapsed` (default true), `inspector.width` (integer 320-640, default 400), `inspector.serviceEndpoints` (default true), `inspector.sectionShortcuts` (default false), `inspector.podRawJson` (default false), `inspector.keepDeletedSnapshot` (default true). An out-of-range width SHALL be rejected on write and replaced by the default with a warning on load.

#### Scenario: Width out of range in the file
- **WHEN** the settings file has `inspector.width = 900`
- **THEN** the effective width is 400 and an invalid-value warning names the key

#### Scenario: Width patch out of range
- **WHEN** a patch sets the width to 100 or 400.5
- **THEN** the patch is rejected and nothing is written

#### Scenario: Remembered sections
- **WHEN** `inspector.rememberCollapsed` is on and the user collapses Events on one pod
- **THEN** Events is collapsed on the next pod opened in the same app session; the memory holds only the kind and section id

#### Scenario: Section shortcuts
- **WHEN** `inspector.sectionShortcuts` is on and focus is in the panel
- **THEN** Alt+1..9 jumps to the Nth section; with the setting off the keys do nothing
