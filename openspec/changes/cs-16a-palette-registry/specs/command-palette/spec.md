## ADDED Requirements

### Requirement: Single command registry for user actions
The system SHALL route global keyboard shortcuts, command palette selections and pods-row actions through one command registry. Every command SHALL have a stable `domain.verb` id, a title, a category, a when-clause, a `mutating` flag and a JSON-Schema-subset argument schema, and its descriptor SHALL be plain JSON data. Dispatch SHALL validate the source, the id, the arguments and the when-clause before running the handler, SHALL return a JSON-serializable result, and SHALL append one entry to a bounded in-memory audit log for every request, accepted or rejected. No command SHALL accept a cluster id; commands act on the window's connected cluster.

#### Scenario: Invalid arguments
- **WHEN** a command is dispatched with an unknown property, a `__proto__` key, or a value that fails its pattern
- **THEN** the handler does not run, the result is `invalidArgs` without echoing the value, and the audit entry records no arguments

#### Scenario: Command not enabled
- **WHEN** `workbench.switchNamespace` is dispatched while no cluster is connected
- **THEN** the result is `disabled` and nothing changes

#### Scenario: Mutating command from an agent
- **WHEN** a command flagged `mutating` is dispatched with source `agent`
- **THEN** the result is `approvalRequired` and the handler does not run

#### Scenario: Agent cannot switch context
- **WHEN** `workbench.switchContext` is dispatched with source `agent` (any args)
- **THEN** the result is `agentForbidden`, the handler does not run, and the audit entry stores no args — an agent is bound to one window and uses that window's kube context (DECISIONS #34)

### Requirement: Command palette
The system SHALL provide a modal command palette with one input: `>` lists enabled commands (fuzzy, with their keybindings), `:` jumps (`:po`, `:<kind>`, `:ctx <name>`, `:ns <name>`), and no prefix searches resource types from API discovery (built-in and CRD). `Ctrl+Shift+P` / `Cmd+Shift+P` SHALL open it in command mode and `Ctrl+P` / `Cmd+P` in resource-type mode; `Ctrl+K` SHALL stay unbound. Escape SHALL close it and return focus to where it was. Context, namespace and kind names SHALL be rendered as text only.

#### Scenario: Jump to a resource type
- **WHEN** the user types `:deploy` and presses Enter
- **THEN** a `resources` tab for `apps/v1/deployments` opens in the main zone pinned to the window's cluster

#### Scenario: Jump to pods
- **WHEN** the user types `:po` and presses Enter while a Pods tab for the current namespace exists
- **THEN** that tab is focused and no second tab or watch is created

### Requirement: Keyboard namespace and context switchers
`Ctrl+Shift+N` / `Cmd+Shift+N` SHALL open the palette as `:ns ` listing the cluster's namespaces (one `v1/namespaces` table page through the existing IPC) plus `All namespaces`; choosing one SHALL open or focus a Pods tab pinned to that namespace through the existing watch path (dedupe, context pin and the large-list gate apply). When listing namespaces fails, the reason SHALL be shown and a typed DNS-1123 namespace name SHALL still be accepted. `Ctrl+Shift+K` / `Cmd+Shift+K` SHALL open the palette as `:ctx ` listing kubeconfig contexts; choosing one SHALL run the normal connect flow and SHALL NOT write the kubeconfig.

#### Scenario: No permission to list namespaces
- **WHEN** listing namespaces returns forbidden and the user types `:ns team-a` and presses Enter
- **THEN** a Pods tab pinned to `team-a` opens and its watch uses namespace `team-a`

#### Scenario: All namespaces
- **WHEN** the user picks `All namespaces`
- **THEN** the Pods tab watches all namespaces with `allowLarge` false, so the large-list warning still applies

### Requirement: Context-sensitive keyboard cheat-sheet
Pressing `?` outside text inputs SHALL open a modal cheat-sheet listing only the bindings in effect for the focus at the time of the key press (global bindings, the table keys when the pods grid had focus, the logs-view keys when a logs tab is focused) and a "Coming from k9s" note stating that `Ctrl+K` does not kill a pod and `Ctrl+D` does not delete. Escape or `?` SHALL close it and return focus.

#### Scenario: From the pods grid
- **WHEN** the pods grid has focus and the user presses `?`
- **THEN** the cheat-sheet shows the Global, Table and Coming from k9s sections

#### Scenario: Typing in the filter
- **WHEN** the filter input has focus and the user types `?`
- **THEN** no cheat-sheet opens
