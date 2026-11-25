## ADDED Requirements

### Requirement: Forward a port from the pod Inspector
The system SHALL render each TCP port of a main container in the pod Inspector Containers section as a button with an icon, the text `<port>/TCP`, an accessible name `Port-forward <port>/<proto> of container <container>` and a tooltip with the same text. Activating it SHALL open the existing port-forward dialog anchored to that button with that port preselected. The local-port rule (empty = any free port, otherwise 1024–65535) and the request contract (`clusterId`, `namespace`, `pod`, `remotePort`, `localPort`; bind `127.0.0.1`) SHALL be unchanged. No backend command, IPC type or dependency SHALL be added.

#### Scenario: Click a TCP port
- **WHEN** the user clicks `8080/TCP` of container `api` in the Inspector of pod `web-0`
- **THEN** the port-forward dialog for `web-0` opens under that button with the `8080` radio checked and focused, and the local port empty

#### Scenario: Port not declared in the describe result
- **WHEN** the dialog opens for a clicked port that the pod describe does not list (or the describe failed)
- **THEN** the `other` entry is selected with the Remote port field showing that port and Start is enabled

#### Scenario: Focus returns
- **WHEN** the dialog is cancelled with Esc or a start succeeds
- **THEN** focus returns to the clicked port button

#### Scenario: Init and ephemeral container ports
- **WHEN** an init or ephemeral container declares a port
- **THEN** it is shown as plain text, not a button

### Requirement: Active state replaces duplicate starts
The system SHALL show a port as active when this window already forwards `<pod>:<port>` in the same cluster and namespace, displaying `127.0.0.1:<local port>`, and SHALL open the forwards list instead of the dialog when it is activated.

#### Scenario: Already forwarded
- **WHEN** this window forwards `web-0:8080` on local port 50123
- **THEN** the `8080/TCP` button shows `127.0.0.1:50123`, its accessible name says it is active, and activating it opens the forwards list and starts nothing

### Requirement: Non-actionable ports state a reason
The system SHALL keep UDP and SCTP ports visible but `aria-disabled` with the visible reason `Only TCP ports can be forwarded`, and SHALL disable every port button with the visible reason `Pod is not running` when the pod phase is not `Running` and `The pod was deleted` in the Inspector deleted state. A disabled button SHALL NOT start anything.

#### Scenario: UDP port
- **WHEN** a main container declares `53/UDP`
- **THEN** its control is `aria-disabled` with the text `Only TCP ports can be forwarded` and a click does nothing

#### Scenario: Pod not running
- **WHEN** the pod phase is `Pending`
- **THEN** all port buttons are `aria-disabled` with the text `Pod is not running`

### Requirement: Safe cluster does not gate Inspector port-forward
The system SHALL NOT disable or nudge the Inspector port buttons on a safe cluster (port-forward is an allowed operation, CS-37).

#### Scenario: Safe cluster
- **WHEN** the window's cluster is flagged safe
- **THEN** an eligible TCP port button is enabled and a click opens the dialog
