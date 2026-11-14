## ADDED Requirements

### Requirement: Forward a local loopback port to a pod port
The system SHALL forward TCP connections accepted on `127.0.0.1:<localPort>` to `<remotePort>` of a pod over the Kubernetes port-forward WebSocket, using the window's existing cluster connection (never a new client, never the kubeconfig current-context, never a `kubectl` process). The listener SHALL bind the IPv4 loopback address only. The local port SHALL be `0` (any free port, reported back) or 1024–65535; the remote port SHALL be 1–65535 whether or not the pod spec declares it. The webview SHALL only send cluster id, namespace, pod, remote port and local port.

#### Scenario: HTTP round trip
- **WHEN** the user presses `Shift+F` on a selected pod row, picks port 8080 and starts the forward with an empty local port
- **THEN** a free local port is chosen, `127.0.0.1:<port>` is shown and copyable, and an HTTP request to it reaches the pod and returns its response

#### Scenario: Local port in use
- **WHEN** the chosen local port is already bound on 127.0.0.1
- **THEN** no request is sent to the API server and the error names the port

#### Scenario: Injected fields are refused
- **WHEN** the start request carries a bind address, host, context, kubeconfig or container field, or an invalid namespace/pod name, or a privileged local port
- **THEN** nothing is bound, nothing is sent to the API server, and a validation error naming the field is shown

### Requirement: Preflight, RBAC and errors
Starting a forward SHALL first check that the pod exists and is Running and SHALL ask a SelfSubjectAccessReview for `create pods/portforward`; a denial SHALL be a Forbidden error whose hint names `pods/portforward` and the namespace. An SSAR that cannot be evaluated SHALL NOT block the start. Error texts SHALL never contain the server message, the SSAR reason, the kubelet error text, the URL, headers or tokens.

#### Scenario: Forbidden
- **WHEN** the user lacks `create pods/portforward` in namespace `shop`
- **THEN** the forward does not start and the error says the user needs permission on `pods/portforward` in `shop`

### Requirement: Forward lifecycle, limits and status
Each TCP connection SHALL use its own WebSocket. Forwards SHALL be capped at 8 per window and 16 per process; concurrent connections at 16 per forward and 32 per process (excess connections closed without a handshake); a connection idle in both directions for 15 minutes SHALL be closed. Byte and connection counters SHALL be available per forward. A forward SHALL end (and report why) when a connection handshake finds the pod gone or forbidden, and SHALL be stopped when the user stops it, its window reloads or is destroyed, or its cluster disconnects or is replaced. The statusbar SHALL show the number of active forwards of the window. Agents SHALL never start forwards (`resource.portForward` is not agent-allowed; no MCP/ACP path).

#### Scenario: Pod deleted
- **WHEN** the forwarded pod is deleted and a new local connection arrives
- **THEN** the forward ends with "pod not found", its local port is released and the badge count drops

#### Scenario: Window closed
- **WHEN** a window with active forwards is closed or reloaded
- **THEN** every listener and WebSocket of that window is closed and no further events are delivered

#### Scenario: Agent request
- **WHEN** an agent dispatches `resource.portForward`
- **THEN** the registry returns `agentForbidden` without reading the arguments
