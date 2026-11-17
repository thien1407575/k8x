## ADDED Requirements

### Requirement: Window labels are assigned by the backend only
The system SHALL identify windows by labels `main` or `cw-<n>` (n canonical decimal, monotonic, never reused within a process). Labels SHALL be assigned by the Rust core; no command, URL or query parameter SHALL let the webview choose a label. The window capability SHALL cover exactly `main` and `cw-*`.

#### Scenario: Label never reused
- **WHEN** window `cw-1` is closed and a new window is opened
- **THEN** the new window is `cw-2`

#### Scenario: Forged label
- **WHEN** a command is invoked from a webview
- **THEN** the window identity is the injected window, never a value from the arguments

### Requirement: Cluster binding is the authority
Each window SHALL be bound to at most one cluster. Every cluster-scoped command SHALL use the binding of the calling window; a client-supplied cluster id SHALL only be an assertion and SHALL be rejected with a static error (no cluster name) when it differs from the binding or the window is unbound.

#### Scenario: Cross-window cluster id
- **WHEN** window B (bound to `staging`) invokes a command with the cluster id of window A (`prod`)
- **THEN** the command fails with a static mismatch error and nothing is read from `prod`

#### Scenario: Stale tab after rebind
- **WHEN** a window was rebound from cluster X to Y and a tab of X issues a command
- **THEN** the command fails with the static mismatch error

### Requirement: Shared connections and window-scoped lifecycle
Windows bound to the same cluster SHALL share one connection. Disconnecting, reconnecting, rebinding or closing one window SHALL NOT stop watches, logs, terminals, exec, port-forwards or tickets owned by another window. The connection SHALL be closed only when the last bound window releases the cluster. Closing or reloading a window SHALL stop everything it owns.

#### Scenario: Close one of two windows
- **WHEN** two windows are bound to `kind-a` and one is closed
- **THEN** the other keeps its watch and connection

#### Scenario: Last window closes
- **WHEN** the only window bound to `kind-a` is closed
- **THEN** its sessions stop and the connection to `kind-a` is closed

#### Scenario: Reconnect with another window bound
- **WHEN** window B connects to `kind-a` while window A is bound to it
- **THEN** B reuses the existing connection and A's resources keep running

### Requirement: New window
The system SHALL provide a New window command (`workbench.newWindow`, not callable by agents) that opens an unbound window, and `window_open` SHALL focus an existing window already bound to the requested cluster instead of opening a duplicate. The number of windows SHALL be capped.

#### Scenario: Focus instead of duplicate
- **WHEN** a window for `kind-a` exists (minimized) and the user opens `kind-a` in a new window
- **THEN** that window is restored and focused and no window is created

#### Scenario: Cap reached
- **WHEN** the window cap is reached
- **THEN** opening another window fails with a static error

### Requirement: Cluster switch policy
The setting `window.onClusterSwitch` SHALL be `newWindow` (default) or `keepTabs`. An unbound window SHALL always connect in place. With `newWindow`, choosing a different cluster in a bound window SHALL open or focus a window for it; with `keepTabs` the window SHALL rebind, stopping its resources for the old cluster, and old tabs SHALL be marked stale.

#### Scenario: newWindow policy
- **WHEN** a window bound to `kind-a` picks `kind-b` and the policy is `newWindow`
- **THEN** a window for `kind-b` opens or is focused and the first window stays on `kind-a`
