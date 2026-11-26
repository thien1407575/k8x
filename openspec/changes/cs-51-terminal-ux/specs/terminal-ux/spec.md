# terminal-ux — spec delta (CS-51)

## ADDED Requirements

### Requirement: Unavailable terminal state
When a terminal cannot start because the app runs in the browser demo or because the window's cluster is a safe cluster, the panel SHALL show one centred card on the panel background in place of the error banner, the xterm host, any pin disclosure and the exit bar. The card SHALL say that nothing was started, SHALL offer no retry, and SHALL NOT leave any white or differently coloured area or strip in the panel.

#### Scenario: browser demo
- **WHEN** opening a local or pod shell is rejected because the k8x desktop app is missing
- **THEN** the card titled "Terminal needs the k8x desktop app" is shown, the xterm host is hidden, and there is no red banner, no Reopen button and no pin control

#### Scenario: safe cluster at open
- **WHEN** the window's cluster is a safe cluster and a terminal tab is shown
- **THEN** the card titled "Terminal is blocked on this cluster" names the cluster as text, no open request is sent, and an "Open safe cluster settings" action is offered when the host provides a handler

#### Scenario: backend refusal
- **WHEN** the open request is refused with a typed safe-cluster error
- **THEN** the same safe card is shown and the error's own message is never displayed

#### Scenario: other failures
- **WHEN** the open fails for any other reason
- **THEN** the existing error banner with the message as text is shown, not the card

#### Scenario: a shell that was already running
- **WHEN** the cluster becomes safe while a shell is running
- **THEN** the existing "Terminal closed" notice applies unchanged

### Requirement: Terminal tab labels
A terminal tab SHALL show a small kind line and a main label: `term` + namespace (or `all namespaces`) for a local shell, `exec` + `<pod>/<container>` for a pod shell. A second and later shell with the same label SHALL read `(N)`. The label SHALL never be the bare word `Terminal` or a bare number while a shell is open. The single-line title used for `title` and assistive text SHALL NOT change.

#### Scenario: duplicates
- **WHEN** two local shells share a pin
- **THEN** the tabs read `checkout` and `checkout (2)` under `term`

#### Scenario: pod shell
- **WHEN** a pod shell opens on container `app` of pod `api-7d9f6c`
- **THEN** the tab reads `exec` over `api-7d9f6c/app`

#### Scenario: browser demo tab
- **WHEN** the app runs in the browser demo
- **THEN** a terminal tab shows a no-desktop icon whose text names the reason, and other tab kinds do not

### Requirement: Context pin chip
A local shell SHALL show, in a header above the terminal, a chip with a pin icon and words that names the pinned namespace (`Pinned: <namespace>` or `all namespaces`). When the pin is lost or not applied the chip SHALL read `Pin lost`, using icon and text in addition to colour. A pod shell SHALL show no pin chip.

#### Scenario: details popover
- **WHEN** the user activates the chip
- **THEN** a dialog opens with the context, the namespace, the status and the existing best-effort pin copy, replacing the former "About terminal pinning" disclosure
- **WHEN** the user presses Escape
- **THEN** the dialog closes and focus returns to the chip

#### Scenario: lost pin
- **WHEN** the pin status becomes lost
- **THEN** the chip reads `Pin lost` and the existing banner still shows the detail; when the status is applied again the chip reads `Pinned: <namespace>`

#### Scenario: untrusted read-back
- **WHEN** a lost pin carries a context name containing markup
- **THEN** it is rendered as text only

### Requirement: No new surface
The change SHALL add no IPC command, no dependency and no colour outside the design tokens. New icons SHALL be internal `<Icon>` drawings and icon-only controls SHALL carry an accessible name and tooltip.
