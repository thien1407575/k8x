## ADDED Requirements

### Requirement: Open pod logs as a pinned activity
The system SHALL let the user open the logs of a pod from the live pods table through a per-row `Logs` button, as a `logs` activity in the bottom zone pinned to the pod's cluster, namespace and name (`target` = `pod/<name>`). Opening the logs of a pod that already has a logs tab SHALL focus that tab instead of opening a second one. The pods table SHALL stay live in the main zone.

#### Scenario: Open logs from the pods table
- **WHEN** the user presses `Logs` on a pod row
- **THEN** a tab `Logs · pod/<name>` opens and is focused in the bottom zone, and the stream starts with the pod's default container, follow on and the last 500 lines

#### Scenario: Open the same pod again
- **WHEN** the user presses `Logs` on a pod whose logs tab is already open
- **THEN** the existing tab is focused and no second stream starts

### Requirement: Bounded, backpressured log streaming
The system SHALL stream log lines from Rust to the window that started the session over one dedicated channel per session, in batches of at most 500 lines or 64 KiB, and SHALL send only while fewer than 256 KiB are unacknowledged by the UI; without acknowledgement it SHALL stop reading from the API server rather than buffer or drop. Lines longer than 16 KiB SHALL be delivered as consecutive chunks marked ` …[truncated]`, never dropped. At most 8 sessions per cluster and 16 per window SHALL run at once. Sessions SHALL stop when their window reloads or closes, when their cluster is disconnected or reconnected, or when the user stops them.

#### Scenario: Slow or paused UI
- **WHEN** the UI stops acknowledging batches
- **THEN** Rust memory for the session stays bounded and the API server read stalls until acknowledgements resume

#### Scenario: Window reload
- **WHEN** the webview reloads while a log session is streaming
- **THEN** the session's tasks are stopped and nothing more is sent

#### Scenario: Session caps
- **WHEN** a window already has 16 live log sessions (or the cluster has 8) and the user opens another
- **THEN** the start fails with a validation error naming the cap

### Requirement: Viewer controls
The logs view SHALL provide a container picker (main, init and ephemeral containers), a previous-container toggle that is disabled for containers that never restarted, `Tail lines` (100, 500, 1000, 5000, All) and `Since` (All time, 5m, 15m, 1h, 6h, 24h) selects, which restart the stream when changed, and display-only toggles for wrap and timestamps.

#### Scenario: Switch container
- **WHEN** the user picks another container
- **THEN** the stream restarts for that container with previous off and an empty buffer

#### Scenario: Previous container
- **WHEN** the selected container has restarted and the user turns on previous
- **THEN** the stream restarts with the logs of the terminated instance

#### Scenario: Timestamps
- **WHEN** the user turns on timestamps
- **THEN** each line shows its API-server timestamp without restarting the stream

### Requirement: Follow, pause and line accounting
The logs view SHALL follow new lines by default, SHALL pause following when the user scrolls up, turns follow off or jumps to a search match, and SHALL then show `<n> new lines` that resumes following when pressed. The view SHALL always show `Showing <N> lines` with the first line's timestamp when known and, when older lines were evicted from the 50,000-line buffer, how many were dropped; `Load older` SHALL restart with four times the tail (at most 50,000).

#### Scenario: Pause and resume
- **WHEN** follow is off and new lines arrive
- **THEN** the view stays in place and shows how many new lines arrived; pressing the indicator scrolls to the end and turns follow on

#### Scenario: Buffer limit
- **WHEN** more than 50,000 lines have arrived
- **THEN** the oldest lines are dropped and the status line says how many older lines were dropped

### Requirement: Search in logs
The logs view SHALL search the loaded lines as a case-insensitive literal by default, or as a regular expression that passes the CS-06 ReDoS guard, highlight every hit, show `<current>/<total>` and move with `Enter`/`Shift+Enter` and Next/Previous buttons, wrapping around. `/` in the log region SHALL focus the search box and `Escape` SHALL clear it. A rejected regular expression SHALL show the guard's message inline.

#### Scenario: Step through matches
- **WHEN** the user searches `timeout` and two lines match
- **THEN** both hits are highlighted, the counter shows `1/2`, and `Enter` moves to `2/2` then wraps to `1/2`

#### Scenario: Dangerous regular expression
- **WHEN** the user enables regular expressions and types `(a+)+$`
- **THEN** no search runs and the guard's error is shown

### Requirement: Untrusted log content
Log lines SHALL be rendered as plain text only: ANSI escape sequences SHALL be removed, carriage returns dropped, and other control and bidirectional-override characters replaced by U+FFFD before display and search. Log content SHALL never be written to application logs or error messages, and API error bodies SHALL never be shown.

#### Scenario: Escape sequences and markup
- **WHEN** a log line contains colour codes, an OSC hyperlink or HTML markup
- **THEN** the codes are removed and the markup is shown as literal text

### Requirement: Closing a live logs tab
Closing a logs tab whose stream is live SHALL ask for confirmation (`Stop and close` / `Cancel`, `Escape` cancels); confirming SHALL stop the stream and close the tab. A logs tab whose stream already ended SHALL close without confirmation. `Close all` SHALL keep live logs tabs. A hidden logs tab (other tab focused, moved to another zone, or window switched to another context) SHALL keep streaming on its pinned cluster and SHALL never be marked stale.

#### Scenario: Confirm stop
- **WHEN** the user closes a tab whose stream is live and confirms
- **THEN** the stream stops and the tab closes

#### Scenario: Cancel
- **WHEN** the user closes a live logs tab and presses Cancel or Escape
- **THEN** the tab and its stream stay

#### Scenario: Window context switch
- **WHEN** the user switches the window to another context while a logs tab streams
- **THEN** the logs tab shows its pinned context label, is not stale, and keeps streaming

### Requirement: Stream states
The logs view SHALL show a skeleton while loading, the sanitized error (reason and hint for API errors) with `Restart` when starting or streaming fails, and `Stream ended` / `Stream stopped` with `Restart` when the stream ends, keeping the lines already received.

#### Scenario: Missing permission
- **WHEN** the user lacks `pods/log` permission
- **THEN** the view shows the 403 reason and the RBAC hint, and `Restart` tries again
