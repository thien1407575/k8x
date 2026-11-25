## ADDED Requirements

### Requirement: Quick-forward a port from the pod Inspector
The system SHALL render each TCP port of a main container in the pod Inspector Containers section as a port chip with the text `<port>/TCP`, an accessible name and tooltip `Forward <port>/<proto> of container <container> to a free local port`. Activating the chip SHALL start a forward to that remote port on a free local port (`localPort` 0) immediately, without opening a dialog. While the start is pending the chip SHALL be `aria-busy` and ignore further activations. A rejected start SHALL show an inline `role="alert"` text produced by the same error-text helper as the port-forward dialog, and SHALL be cleared by the next attempt. The request contract (`clusterId`, `namespace`, `pod`, `remotePort`, `localPort`; bind `127.0.0.1`) SHALL be unchanged. No backend command, IPC type or dependency SHALL be added.

#### Scenario: Click the port text
- **WHEN** the user clicks the `8080/TCP` chip of container `api` in the Inspector of pod `web-0`
- **THEN** a forward `web-0:8080` is started with `localPort` 0, no dialog opens, the chip is `aria-busy` until it resolves and then shows the active state

#### Scenario: Double click
- **WHEN** the chip is clicked again while its start is pending
- **THEN** no second forward is started

#### Scenario: Start fails
- **WHEN** the start is rejected with an `IpcError`
- **THEN** an inline alert shows the dialog's start-error text after the controls, the chip is enabled again, and the next click clears the alert

### Requirement: Open the port-forward popup from a forward icon button
The system SHALL render next to each such chip an icon-only button (`port-forward` icon, accessible name and tooltip `Port-forward <port>/<proto> of container <container>`). Activating it SHALL open the existing port-forward dialog anchored to that icon button with that port preselected, and focus SHALL return to that icon button when the dialog is cancelled or a start succeeds. The local-port rule (empty = any free port, otherwise 1024–65535) SHALL be unchanged.

#### Scenario: Click the forward icon
- **WHEN** the user clicks the forward icon of `8080/TCP` of container `api` in the Inspector of pod `web-0`
- **THEN** the port-forward dialog for `web-0` opens under that icon button with the `8080` radio checked and focused, and the local port empty; no forward is started yet

#### Scenario: Port not declared in the describe result
- **WHEN** the dialog opens for a port that the pod describe does not list (or the describe failed)
- **THEN** the `other` entry is selected with the Remote port field showing that port and Start is enabled

#### Scenario: Focus returns
- **WHEN** the dialog is cancelled with Esc or a start succeeds
- **THEN** focus returns to the forward icon button that opened it

#### Scenario: Init and ephemeral container ports
- **WHEN** an init or ephemeral container declares a port
- **THEN** it is shown as plain text, with neither a chip button nor an icon button

### Requirement: Active state replaces duplicate starts
The system SHALL show a port as active when this window already forwards `<pod>:<port>` in the same cluster and namespace, displaying `127.0.0.1:<local port>` on the chip, and SHALL open the forwards list instead of starting a forward when the chip is activated. The forward icon button SHALL stay available.

#### Scenario: Already forwarded
- **WHEN** this window forwards `web-0:8080` on local port 50123
- **THEN** the `8080/TCP` chip shows `127.0.0.1:50123`, its accessible name says it is active, and activating it opens the forwards list and starts nothing

### Requirement: Non-actionable ports state a reason
The system SHALL keep UDP and SCTP ports visible but with both controls `aria-disabled` and the visible reason `Only TCP ports can be forwarded`, and SHALL disable both controls of every port with the visible reason `Pod is not running` when the pod phase is not `Running` and `The pod was deleted` in the Inspector deleted state. A disabled control SHALL NOT start anything.

#### Scenario: UDP port
- **WHEN** a main container declares `53/UDP`
- **THEN** its chip and icon button are `aria-disabled` with the text `Only TCP ports can be forwarded` and a click on either does nothing

#### Scenario: Pod not running
- **WHEN** the pod phase is `Pending`
- **THEN** all port chips and icon buttons are `aria-disabled` with the text `Pod is not running`

### Requirement: Safe cluster does not gate Inspector port-forward
The system SHALL NOT disable or nudge the Inspector port chips or icon buttons on a safe cluster (port-forward is an allowed operation, CS-37).

#### Scenario: Safe cluster
- **WHEN** the window's cluster is flagged safe
- **THEN** an eligible TCP port's chip quick-forwards and its icon button opens the dialog
