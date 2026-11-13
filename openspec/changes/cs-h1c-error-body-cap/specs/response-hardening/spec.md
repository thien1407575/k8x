## ADDED Requirements

### Requirement: Capped error bodies
For metrics, generic table, discovery and events requests, k8x SHALL read at most 64 KiB of a 4xx/5xx response body and SHALL stop reading once that cap is exceeded. The error SHALL be classified by the HTTP status code. A server reason token or metrics details SHALL be used only when the whole body fits the cap, decodes as a status object, and does not claim a different status code. The server message SHALL never be kept.

#### Scenario: Stalled huge error body
- **WHEN** the API server answers 403 with a declared 64 MiB body and then stops sending
- **THEN** the request fails as forbidden with reason `http 403` within a few seconds, long before the request timeout

#### Scenario: Inconsistent status body
- **WHEN** the API server answers HTTP 403 with a status body claiming 404 `NotFound`
- **THEN** the error is forbidden with reason `http 403`

### Requirement: Memory bounded by caps, not by body content
Turning cluster text into display strings SHALL cap the text before neutralizing characters, so that the memory used depends on the display cap, not on the input length. A metrics list SHALL decode at most 16 384 containers across all its samples; when the budget is exhausted the remaining samples SHALL be skipped without decoding and the list SHALL be marked truncated.

#### Scenario: Huge control-character table cell
- **WHEN** a Table cell is a 15 MiB string of C1 control characters
- **THEN** the cell shows 255 replacement characters followed by `…` and parsing allocates less than 1 MiB

#### Scenario: Container flood in a metrics list
- **WHEN** metrics-server returns 2000 samples of 256 containers each
- **THEN** the usage list is available, marked truncated, and holds at most 16 384 decoded containers

### Requirement: No raw text in transport errors and pod rows
A transport-level error caused by a middleware/connection failure SHALL report the static reason `request failed`; an authentication failure SHALL report `authentication failed`; any other transport summary SHALL pass the shared display policy and be at most 160 characters. Pod row text (name, namespace, status, IP, node) SHALL pass the shared display policy; the status SHALL be at most 64 characters.

#### Scenario: Exec plugin output in an auth error
- **WHEN** a request fails because the exec credential plugin failed and its output contains a token
- **THEN** the error reason is `authentication failed` and contains no plugin output

#### Scenario: Terminal escape in pod status
- **WHEN** a pod's waiting reason contains an OSC 52 clipboard escape sequence
- **THEN** `k8x get pods` shows the status with the control characters replaced by U+FFFD

### Requirement: Escaped echo in connect and log validation
The "connect cancelled" message and log-request validation errors SHALL echo caller values (context, pod, namespace, container) escaped and limited to their first 64 characters.

#### Scenario: Hostile context name
- **WHEN** a connect to a context whose name contains an ANSI escape sequence is cancelled
- **THEN** the message shows the escape sequence as visible `\u{1b}` text

### Requirement: Events section works under React StrictMode
The Inspector events section SHALL show the loaded events and honour Refresh when rendered inside React `StrictMode`, while keeping at most one events request in flight.

#### Scenario: StrictMode mount
- **WHEN** the Inspector events section mounts inside `StrictMode`
- **THEN** the events list is shown instead of a permanent "Loading events…"
