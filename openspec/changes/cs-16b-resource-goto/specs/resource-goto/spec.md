## ADDED Requirements

### Requirement: Go-to object from the palette
The system SHALL let the user find objects by name from the palette, both without a prefix (`Ctrl+P`) and in `:` jumps, across the common kinds the cluster serves, in the current namespace unless `-n <ns>` or `-A` is given; a kind before the name SHALL narrow the search. Each hit SHALL show the name and `kind · namespace · status`, after the resource-type hits. Enter SHALL open a pod hit in its inspector and any other hit in its table with the row selected. Names SHALL render as text only.

#### Scenario: Find a deployment by name
- **WHEN** the user presses `Ctrl+P` on `prod-eu-west` (namespace `checkout`), types `payments` and selects the Deployment hit
- **THEN** a `resources` tab for `apps/v1/deployments` in `checkout` opens with the `payments` row selected and the grid focused

#### Scenario: Find a pod by name
- **WHEN** the user types part of a pod name and presses Enter on the pod hit
- **THEN** the pod's inspector opens

#### Scenario: Kind-qualified jump
- **WHEN** the user types `:po pay`
- **THEN** only pod hits are listed (the former "object names after a kind are not supported yet" error no longer exists)

### Requirement: Bounded object index
The object search SHALL take pods from the live pods watch cache when it covers the scope, and SHALL otherwise request one Table page of at most 200 rows per kind and scope, never following continue tokens. Per palette opening it SHALL keep at most 3 requests in flight, one per kind, and 18 lists in total; typing another name SHALL NOT send a request. Cut lists SHALL be reported; failures SHALL show only the IPC reason or "request failed".

#### Scenario: Pods come from the cache
- **WHEN** a live Pods tab for `checkout` exists and the user searches a name in `checkout`
- **THEN** no pods list request is sent, and every other kind is requested once with `limit: 200` and no continue token

#### Scenario: All namespaces stays capped
- **WHEN** the user searches with `-A`
- **THEN** each kind is requested once across all namespaces with `limit: 200`, and cut lists are reported

### Requirement: Secrets are indexed by name only
Secrets SHALL NOT be part of the default search and SHALL be listed only when the user names the kind. A Secret entry SHALL keep only its name and namespace; the Secret's table cells SHALL never be read or shown.

#### Scenario: Search secrets explicitly
- **WHEN** the user types `secret db`
- **THEN** the hit `db-creds` shows `Secret · checkout` and no cell value of the Secret table appears anywhere in the UI

### Requirement: Pasted resource paths
The palette SHALL accept pasted `kind/name` (`pod/nginx-abc -n web`, `deployment.apps/api`) and `context/namespace/kind/name` and offer one item that opens the object directly, without listing. A path whose context differs from the window's SHALL only offer the user's context switch; it SHALL NOT open anything on another context. Flags other than `-n`/`--namespace`/`-A`/`--all-namespaces` (including `--context`, `--kubeconfig`, `--cluster`) SHALL be rejected.

#### Scenario: Paste a kubectl name
- **WHEN** the user pastes `deployment.apps/checkout-api -n checkout` and presses Enter
- **THEN** the Deployments table of `checkout` opens with `checkout-api` selected, and no search list was requested

#### Scenario: Path on another context
- **WHEN** the user pastes `kind-k8x-test/default/pod/x` while the window is on `prod-eu-west`
- **THEN** the only item is "Switch to context kind-k8x-test"; choosing it runs the normal connect flow and opens no inspector

### Requirement: Editable breadcrumb
The titlebar SHALL show a breadcrumb `cluster ▸ namespace ▸ kind ▸ name` for the main zone's active tab. Each level SHALL be a keyboard-operable button that dispatches an existing registry command with source `menu`; changing one level SHALL keep the others. No breadcrumb request SHALL carry a cluster or context argument. Texts SHALL be rendered as text only.

#### Scenario: Change namespace, keep the kind
- **WHEN** the main tab is Deployments in `checkout` and the user picks `kube-system` from the breadcrumb's namespace level
- **THEN** Deployments of `kube-system` open and the breadcrumb shows `prod-eu-west ▸ kube-system ▸ deployments`

#### Scenario: Change kind, keep the namespace
- **WHEN** the user picks ConfigMap from the breadcrumb's kind level while the main tab is Pods in `checkout`
- **THEN** ConfigMaps of `checkout` open

#### Scenario: Cluster level only opens the picker
- **WHEN** the user activates the cluster level
- **THEN** the context picker (`:ctx `) opens; the context changes only if the user then chooses one

### Requirement: Recent and pinned items
The palette SHALL show, on empty text, the pinned and then the recent objects, kinds and namespaces opened from the palette on the window's current cluster. `Ctrl+Enter` / `Cmd+Enter` SHALL toggle the pin of the active item and keep the palette open. The lists SHALL live in memory for the session only and SHALL never show entries of another cluster.

#### Scenario: Reopen a recent object
- **WHEN** the user opened `payments` from the palette and presses `Ctrl+P` again
- **THEN** the first item is `payments`; after `Ctrl+Enter` it is shown as pinned; after switching to another context neither appears

### Requirement: Go-to arguments in the command registry
The command catalog SHALL keep its 18 command ids and agent rules. `view.showResource` SHALL accept an optional `select` (object name, 1–253 characters, no `/` or control characters) that selects that row once the table lists it (`v1/pods`: opens the pod's inspector; requires a namespace). `workbench.showPalette` SHALL accept an optional palette scope `namespace` and `gvr`. No argument SHALL name a cluster, context or kubeconfig; `workbench.switchContext` SHALL remain refused for agents.

#### Scenario: Agent goes to an object in its window
- **WHEN** an agent dispatches `view.showResource {gvr: "apps/v1/deployments", namespace: "checkout", select: "payments"}`
- **THEN** the request is accepted, while `workbench.switchContext` from an agent is still `agentForbidden`
