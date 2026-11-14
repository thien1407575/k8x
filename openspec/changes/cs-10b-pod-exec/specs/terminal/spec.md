## ADDED Requirements

### Requirement: Interactive shell in a pod container
The system SHALL open an interactive tty shell in a chosen container of a pod over the Kubernetes exec WebSocket, using the window's existing cluster connection (never a new client and never the kubeconfig current-context). The command SHALL be exactly one fixed absolute path, `/bin/sh` by default or `/bin/bash` only when the user explicitly chooses it; the webview SHALL only send cluster id, namespace, pod, container, a shell enum and a size.

#### Scenario: Shell round trip
- **WHEN** the user presses `s` on a selected pod row (or the Inspector "Shell" button) and picks a container
- **THEN** a terminal tab opens running `/bin/sh` in that container, input reaches the shell, output is shown, and resizing the tab changes `stty size`

#### Scenario: Missing shell
- **WHEN** the user opens `/bin/bash` in a container that has no bash
- **THEN** the session ends with "shell not found" naming `/bin/bash` and offers to reopen with `/bin/sh`

#### Scenario: Injected names or commands are refused
- **WHEN** the request carries a command/env/context field, a shell other than `sh`/`bash`, or a namespace/pod/container that is not a valid DNS-1123 name
- **THEN** nothing is sent to the API server and a validation error is shown

### Requirement: Exec errors and RBAC
A `403` on `pods/exec` SHALL be shown as a Forbidden error whose hint names `pods/exec` and the namespace, after exactly one request (no retry). Error texts SHALL never contain the server message, the exec URL, headers or tokens.

#### Scenario: Forbidden
- **WHEN** the user lacks exec permission in namespace `shop`
- **THEN** the terminal does not open and the error says the user needs permission on `pods/exec` in `shop`

### Requirement: Exec session lifecycle and limits
Exec sessions SHALL be capped at 8 per window and 16 per process (separate from local shells), SHALL deliver output under the 256 KiB credit window, SHALL report how the session ended (exit code, shell not found, failure reason token, or connection lost) as the last event, and SHALL be closed when their tab closes, their window reloads or is destroyed, or their cluster disconnects or is replaced. Agents SHALL never open exec sessions (`resource.shell` is not agent-allowed; no MCP/ACP path).

#### Scenario: Window closed
- **WHEN** a window with open pod shells is closed or reloaded
- **THEN** every exec WebSocket of that window is aborted and no further events are delivered

#### Scenario: Agent request
- **WHEN** an agent dispatches `resource.shell`
- **THEN** the registry returns `agentForbidden` without reading the arguments
