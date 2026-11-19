## ADDED Requirements

### Requirement: Forward a Service port
The system SHALL let the user start a port-forward for a Service port from the Service inspector. The backend SHALL resolve the Service port to a Ready backing pod and pod port (EndpointSlices first, then the Service selector; a named targetPort is resolved against the pod's container ports) and forward to that pod. The listener SHALL bind `127.0.0.1` only.

#### Scenario: Click a port
- **WHEN** the user clicks port `80/TCP` of Service `web` and confirms the popover with local port 8080
- **THEN** a forward `localhost:8080` to a Ready pod of `web` is active and the port row shows `localhost:8080` with Copy and Stop actions (no Open-in-browser in v1)

#### Scenario: Named targetPort
- **WHEN** the Service port has `targetPort: http` and the pod container port named `http` is 8080
- **THEN** the forward targets pod port 8080

#### Scenario: Header button
- **WHEN** the user presses the header "Port-forward" button
- **THEN** the same popover opens with a port picker listing the Service's TCP ports

#### Scenario: No ready pod
- **WHEN** no Ready backing pod exists
- **THEN** the start fails with the message `No ready endpoints` and no listener remains bound

#### Scenario: Non-TCP port rejected
- **WHEN** a start request names a declared Service port whose protocol is UDP or SCTP
- **THEN** the backend rejects it with `invalid` and a clear message such as `Port 53 is UDP; only TCP can be forwarded`, and no listener is bound

#### Scenario: Not forwardable
- **WHEN** the Service is `ExternalName` or has no selector
- **THEN** its port rows are disabled and show the reason, and a start request is rejected by the backend

### Requirement: Service forward ownership and lifecycle
A Service forward SHALL belong to the window that started it, appear in the existing port-forward registry and panel, and end when that window closes or rebinds to another cluster. It SHALL keep the pod chosen at start; when that pod goes away it SHALL end with an event and the UI SHALL offer Restart. Agents SHALL NOT be able to start it.

#### Scenario: Pod dies
- **WHEN** the chosen pod is deleted while the forward is active
- **THEN** the forward ends with an `ended` event and the ended row stays until Restart or Dismiss; Restart re-sends the original `ServicePortForwardRequest` (kept client-side as namespace, service, servicePort, localPort) and re-resolves the Service

#### Scenario: Ended while disconnected
- **WHEN** the forward ended because the cluster disconnected (`clusterDisconnected`)
- **THEN** the row shows `Ended: cluster disconnected` with Restart disabled until the cluster is connected again; `forbidden` shows `Ended: permission denied` and `listenerFailed` shows `Ended: local listener failed`

#### Scenario: Forward limit reached
- **WHEN** the window already has 8 active forwards (CS-11 caps: 8 per window, 16 per process)
- **THEN** the port rows and header button are disabled with the reason `Port-forward limit reached (8 per window)`

#### Scenario: Agent attempt
- **WHEN** an agent source invokes `resource.portForwardService`
- **THEN** the command is refused as not agent-allowed
