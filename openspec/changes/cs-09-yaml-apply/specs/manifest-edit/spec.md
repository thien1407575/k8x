## ADDED Requirements

### Requirement: View an object's manifest
The system SHALL show the manifest of one object addressed by group/version/resource, namespace and name, fetched with a single size-capped GET over the window's existing cluster connection (never a new client, never the kubeconfig current-context). The displayed text SHALL omit `metadata.managedFields` and `metadata.resourceVersion`, and SHALL escape bidirectional, invisible and control characters without losing data. Every request field SHALL be validated before any request is sent.

#### Scenario: View a pod
- **WHEN** the user presses `y` on a selected pod row
- **THEN** a `YAML · pod/<name>` tab opens in the main area and shows the pod's manifest without managed fields

#### Scenario: Path injection
- **WHEN** the request names an object such as `a/../../secrets/x` or carries an unknown field such as `context`
- **THEN** nothing is sent to the API server and a validation error naming the field is shown

### Requirement: Secrets are masked and view-only
The system SHALL replace every value of a Secret's `data` and `stringData`, and its `kubectl.kubernetes.io/last-applied-configuration` annotation, with `<masked>` before display, and SHALL refuse to dry-run or apply a Secret (decided by the target resource and by the document kind) before any request. Secret values SHALL never be logged or sent to any agent path.

#### Scenario: Secret opened
- **WHEN** the user opens the manifest of a Secret
- **THEN** keys are listed with masked values, the editor is read-only, and no Review or Apply action is offered

### Requirement: Dry-run, diff and confirmed server-side apply
Editing SHALL require a server-side dry-run (`dryRun=All`, server-side apply with field manager `k8x`, `force=false`, strict field validation) that returns the live object and the server's result for a diff, before any write. Apply SHALL write exactly the document that was dry-run (single-use ticket bound to the window, cluster, object, body and force flag; valid 10 minutes) and SHALL only happen after the user confirms. The edited document SHALL be at most 1 MiB; responses at most 4 MiB.

#### Scenario: Edit a ConfigMap
- **WHEN** the user adds an unowned field (e.g. `data.extra`), presses "Review changes", sees the diff and confirms Apply (editing a field owned by another manager such as `kubectl-create` conflicts first — design D7)
- **THEN** the object on the cluster has the new value and `k8x` is among its field managers

#### Scenario: Edit after review
- **WHEN** the user edits the text again after a dry-run
- **THEN** the diff and the Apply action disappear until a new dry-run

#### Scenario: Stale ticket
- **WHEN** an apply names a ticket that was already used, expired, or belongs to another window or cluster
- **THEN** nothing is sent and an "unknown or expired apply ticket" error is shown

### Requirement: Conflicts and forced apply
A dry-run or apply rejected with field-manager conflicts SHALL list each conflicting field and the manager that owns it, without echoing the server message. Overriding owners SHALL require a separate confirmation, a new forced dry-run with its own diff, and the normal Apply confirmation. Invalid documents SHALL list field paths and cause types only. Agents SHALL never edit or apply manifests (`resource.editYaml` is not agent-allowed; no MCP/ACP path).

#### Scenario: Field owned by another manager
- **WHEN** another field manager owns `data.mode` and the user reviews a change to it
- **THEN** the conflict list shows `.data.mode — managed by <manager>` and no Apply is offered until the user confirms an override and reviews the forced diff

#### Scenario: Agent request
- **WHEN** an agent dispatches `resource.editYaml`
- **THEN** the registry returns `agentForbidden` without reading the arguments
