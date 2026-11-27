# Spec delta — logs-ux (CS-50)

## ADDED Requirements

### Requirement: Level is shown as text and token colour
A log line that declares a level SHALL show a text tag (`ERR`, `WARN`, `INFO`, `DBG`) coloured only with the `err`, `warn`, `info`, `faint` tokens, and SHALL carry `data-level`. Detection SHALL inspect at most the first 256 characters and SHALL NOT match a level word that appears later in the message.

#### Scenario: logfmt error
- **WHEN** a line `level=error msg="boom"` is shown
- **THEN** it has `data-level="error"`, a tag `ERR` in `text-err`, and its message is `text-err`

#### Scenario: no level
- **WHEN** a line `request failed with error 500` is shown
- **THEN** it has no `data-level` and no tag, and the message column stays aligned

### Requirement: Readable timestamps
With timestamps on, each line SHALL show UTC `HH:MM:SS.mmm` (fraction truncated to milliseconds) and SHALL expose the original value as its tooltip. An unparseable value SHALL be shown unchanged.

#### Scenario: nanoseconds
- **WHEN** `ts` is `2026-11-12T09:00:00.123456789Z`
- **THEN** the line shows `09:00:00.123` and the tooltip is the full original string

### Requirement: Target at body size
The Logs view SHALL name its pod and namespace in a header at no less than the body-small size, and SHALL use no text smaller than that anywhere in the view.

#### Scenario: header
- **WHEN** a Logs tab opens for pod `p` in namespace `n`
- **THEN** a header shows `p` and `n` and no element in the view uses the 2xs size

### Requirement: Icon controls
Load older and Follow SHALL be icon-only controls with an accessible name (`Load older lines`, `Follow`), a tooltip, a 24 px minimum target and a visible focus ring. Follow SHALL expose its state through `aria-pressed`. The Follow glyph SHALL NOT be a download glyph.

#### Scenario: Load older
- **WHEN** the tail is not "All" and the user activates Load older lines
- **THEN** the stream restarts with 4× the tail, capped at 50 000

### Requirement: Previous container is announced
While the previous-container toggle is on, the view SHALL show a status strip naming the container and its restart count; it SHALL NOT be shown otherwise.

#### Scenario: toggle
- **WHEN** the user turns Previous container on for `api` (7 restarts)
- **THEN** a status strip reads "Previous instance of api · restarted 7×", and it disappears when the toggle is turned off
