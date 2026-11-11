## ADDED Requirements

### Requirement: Activities pinned to cluster and namespace
The system SHALL represent every workbench view as an activity (tab) that records, at open time, the kubeconfig context (`clusterId`) and namespace (`"*"` for all namespaces) it belongs to, and SHALL never silently re-target an existing activity to another cluster.

#### Scenario: Connecting opens a pinned pods tab
- **WHEN** the user connects to a context from the title-bar picker
- **THEN** a `Pods · <defaultNamespace>` tab pinned to that context opens (or the identical existing tab is focused) in the main zone and shows the live pods table

#### Scenario: Switching the window's context keeps old tabs, marked
- **WHEN** the user connects the window to a different context
- **THEN** tabs pinned to the previous context stay open, show that context's name, data tabs are marked `stale`, their live subscription stops, and selecting one shows `stale — pinned <ctx> ≠ window <ctx>` with "Switch window to <ctx>" and "Close tab" actions

#### Scenario: Switch window back without duplicating tabs
- **WHEN** the user chooses "Switch window to <ctx>" on a stale tab
- **THEN** the window reconnects to that context, the same tab becomes live again, and no new tab is created; the kubeconfig and its current-context are never modified

### Requirement: Zoned tab strips with Move to, Pin and Close all
The system SHALL provide keyboard-accessible tab strips for the main, bottom and right zones, each tab offering Move to (other zones), Pin/Unpin, Close and Close all, with at most 20 tabs per zone (evicting the least recently focused unpinned, non-session tab).

#### Scenario: Move a tab to the bottom panel
- **WHEN** the user chooses "Move to Bottom panel" on the live pods tab
- **THEN** the tab and its live view move to the bottom panel without restarting the subscription and the main zone shows an empty state with "Open Pods"

#### Scenario: Close all keeps pinned and live-session tabs
- **WHEN** the user chooses "Close all"
- **THEN** every unpinned tab without a live session closes, pinned tabs and live-session tabs remain, and the live pods subscription stops if its tab closed

#### Scenario: Hidden zones stop watching
- **WHEN** the user hides the bottom panel (`Ctrl+J`) while it holds the live pods tab
- **THEN** the pods subscription stops, and showing the panel again resubscribes with the same arguments

### Requirement: Tab focus history
The system SHALL keep a bounded history (50 entries) of focused activities and navigate it with `Alt+←` / `Alt+→`, skipping closed activities, and SHALL always prevent the webview's own back/forward navigation for these keys.

#### Scenario: Back and forward between tabs
- **WHEN** the user focused tab A then tab B and presses `Alt+←`, then `Alt+→`
- **THEN** tab A becomes active, then tab B again, and the webview never navigates or reloads

### Requirement: Server version on the connection banner
The system SHALL show the API server version (`/version`, bounded by a 10 s timeout, reduced to at most 64 ASCII graphic characters) on the connected banner, and SHALL show `—` with the sanitized reason when it cannot be read, without changing the connection state.

#### Scenario: Version shown after connect
- **WHEN** the window is connected to a cluster
- **THEN** the banner shows `<context> · <env> · <gitVersion> · connected`

#### Scenario: Version unavailable
- **WHEN** `/version` times out or fails
- **THEN** the banner version segment shows `—` whose tooltip carries the sanitized reason (never a response body) and the banner still reads `connected`
