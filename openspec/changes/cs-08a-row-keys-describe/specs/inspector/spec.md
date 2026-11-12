## ADDED Requirements

### Requirement: Keyboard row selection in the pods table
The live pods table SHALL be a focusable grid in which the arrow keys, Page Up/Down and Home/End move a single selected row, and clicking a row SHALL select it and focus the grid. Selection SHALL follow the pod (namespace and name) across live updates; when the selected pod disappears the selection SHALL move to the row now at the same position. The table without row actions SHALL behave exactly as before.

#### Scenario: Select with arrows
- **WHEN** the grid has focus and the user presses Down twice
- **THEN** the second pod row is selected and announced as the active descendant of the grid

#### Scenario: Selected pod deleted
- **WHEN** the selected pod is removed by a live update
- **THEN** the row now at the same position becomes selected

### Requirement: Single-letter row actions
While the grid has focus and a row is selected, `Enter` SHALL open the inspector of that pod keeping focus on the table, `d` SHALL open the same inspector and move focus into it, and `l` SHALL open its logs exactly like the row's Logs button. `s`, `y` and `Shift+F` SHALL show the status message `<Shell|YAML|Port forward> (<key>) is not available yet` and do nothing else until their features exist. Keys held with Ctrl, Meta or Alt, the chord prefix `g`, and Delete SHALL do nothing; no key SHALL perform a destructive action. `/` and `r` SHALL keep opening the filter and refreshing while the grid has focus. Keys pressed on a control inside a row SHALL NOT trigger row actions.

#### Scenario: Open the inspector
- **WHEN** the user presses Enter on a selected pod
- **THEN** a tab `Inspector · pod/<name>` opens in the right sidebar pinned to the pod's cluster and namespace, and focus stays on the table

#### Scenario: Describe moves focus
- **WHEN** the user presses `d` on a pod whose inspector is already open
- **THEN** the existing tab is focused (no second tab) and keyboard focus moves into the inspector

#### Scenario: Feature not available yet
- **WHEN** the user presses `s` on a selected pod
- **THEN** the status message `Shell (s) is not available yet` appears and no tab or request is made

### Requirement: Read-only pod describe
The system SHALL describe a pod through one read-only `GET` of that pod, bounded by 10 seconds, after validating the namespace as a DNS-1123 label and the pod name as a DNS-1123 subdomain before any request. Errors SHALL never contain the API server's response body. The result SHALL contain the pod status as shown in the pods table, phase, node, IPs, QoS class, service account, priority class, controlling owner, creation time, labels, annotations, conditions and, per container (main, init, ephemeral), image, readiness, restart count, current and last state, an OOMKilled flag, raw resource requests and limits, ports, env vars and envFrom sources.

#### Scenario: Invalid name
- **WHEN** the namespace or pod name is not a valid DNS-1123 name
- **THEN** the call fails with a validation error naming the field and no request is sent

#### Scenario: OOMKilled container
- **WHEN** a container's last state is terminated with reason `OOMKilled`
- **THEN** the inspector shows an `OOMKilled` badge on that container only

#### Scenario: Unset limit
- **WHEN** a container sets a memory limit but no CPU limit
- **THEN** the CPU limit shows `—`, never `0`

### Requirement: Secrets never cross IPC in describe
The describe result SHALL show env values sourced from Secrets, and `envFrom` Secret sources, only as references (Secret name and key), SHALL replace literal env values and label/annotation values whose name is sensitive with `***REDACTED***`, SHALL omit the `kubectl.kubernetes.io/last-applied-configuration` annotation (reporting only its size) and SHALL omit container command and arguments. No Secret object SHALL be read.

#### Scenario: Secret reference
- **WHEN** an env var comes from `secretKeyRef {name: db-creds, key: username}`
- **THEN** the inspector shows `secret db-creds/username` and no value

### Requirement: Untrusted describe content is bounded and inert
Every string of the describe result SHALL have control and bidi characters neutralised and SHALL be length-capped with a visible truncation marker; every list SHALL be capped and the result SHALL say when entries were omitted. The inspector SHALL render all of it as plain text, show where the numbers come from and when they were fetched (`source: kube API`), and offer Refresh and Retry.

#### Scenario: Hostile annotation
- **WHEN** an annotation value contains markup and bidi overrides
- **THEN** it is shown as literal text with the bidi characters replaced, and no element is created from it
