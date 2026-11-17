## ADDED Requirements

### Requirement: ConfigMap data view
The object panel SHALL show a ConfigMap's `data` as key/value pairs rendered as text, each value sanitized and capped at 64 KiB with a truncated flag. `binaryData` keys SHALL show only the key and byte size.

#### Scenario: ConfigMap values
- **WHEN** the user opens a ConfigMap with two data keys
- **THEN** both keys and their values are shown as text

#### Scenario: Oversized value
- **WHEN** a value exceeds 64 KiB
- **THEN** it is cut at the cap and marked truncated

#### Scenario: ConfigMap value copy
- **WHEN** the user presses Copy on a ConfigMap value
- **THEN** that value goes to the clipboard and "Copied" or "Copy failed" is announced (ConfigMap values are not secret; Secret Copy rules are unchanged)

### Requirement: Secret values masked by default
The object panel SHALL list a Secret's keys with a masked value and byte size. The backend SHALL NOT return any Secret value in a list or object view.

#### Scenario: Secret opens masked
- **WHEN** the user opens a Secret
- **THEN** every key shows a mask and its size, and no value is present in any payload

### Requirement: Audited per-key reveal
A user SHALL be able to reveal one Secret key at a time. The backend SHALL decode base64 server side, return only that key, and write a value-free audit record for every attempt. Non-UTF-8 values SHALL be reported as binary with a length and never returned as text. The command SHALL NOT be available to agents, MCP or LLM context. There SHALL be no reveal-all.

#### Scenario: Reveal one key
- **WHEN** the user presses Reveal on one key
- **THEN** only that key's text is shown and one audit record is written without the value

#### Scenario: Binary value
- **WHEN** the user presses Reveal on a non-UTF-8 value
- **THEN** the panel shows "binary, N bytes" and no text

#### Scenario: Value over the cap
- **WHEN** the user presses Reveal on a value larger than 64 KiB
- **THEN** the command returns `tooLarge` with the byte length only and no value is returned

#### Scenario: Reveal throttle
- **WHEN** one window has made 30 reveals in the last minute and requests another
- **THEN** the command refuses with a distinct throttled error, the row shows "Too many reveals — wait a minute and try again", and other rows stay usable

#### Scenario: Audit on every attempt
- **WHEN** a reveal is attempted and it succeeds, returns binary or too large, finds no key or object, is forbidden, is invalid or is throttled
- **THEN** exactly one value-free audit record is written for that attempt

#### Scenario: Agent attempt
- **WHEN** an agent tries to invoke the reveal command
- **THEN** it is refused as agent-forbidden

### Requirement: Re-masking
A revealed value SHALL be masked again when the panel closes, when another object or target is opened, when the object panel is refreshed, when the connection goes stale or disconnects, when the pod "Config & env" section is collapsed, when the tab changes, and 30 seconds after reveal. After a mask event no value SHALL remain in the DOM. A reveal response that resolves after a mask event (an older generation) SHALL be discarded and never rendered. Copy of a Secret value SHALL be enabled only for a revealed value.

#### Scenario: Timeout
- **WHEN** 30 seconds pass after a reveal
- **THEN** the value is masked again and Copy is disabled

#### Scenario: Refresh, stale or disconnect
- **WHEN** the user refreshes the object panel, or the connection becomes stale or disconnected
- **THEN** every revealed value is masked again at once

#### Scenario: Section collapse
- **WHEN** the user collapses the pod "Config & env" section while values are revealed
- **THEN** all values are masked and none remains in the DOM; re-expanding may reuse the cached masked references

#### Scenario: Stale reveal response
- **WHEN** a reveal is in flight and a mask event occurs (unmount, object switch, stale, Refresh, collapse, timer, tab change) before the response arrives
- **THEN** the late response is dropped and the value is never rendered

### Requirement: Pod config references
Pod detail SHALL, on expanding the env/config section, resolve: `configMapKeyRef` env values (shown), `secretKeyRef` env values (masked, revealable per key through the same command), and `envFrom` and ConfigMap/Secret volumes (key lists with a link to the object). Nothing SHALL be fetched before the section is expanded.

#### Scenario: Lazy resolution
- **WHEN** a pod panel opens and the section stays collapsed
- **THEN** no ConfigMap or Secret is read

#### Scenario: Env from ConfigMap
- **WHEN** the section is expanded for a pod with a `configMapKeyRef` env
- **THEN** the resolved value is shown

### Requirement: Non-fatal read errors
A forbidden read SHALL show "No permission to read <kind>"; a missing object or key SHALL show "Not found". Neither SHALL close or break the rest of the panel, and server error messages SHALL NOT be echoed.

#### Scenario: Forbidden
- **WHEN** the user lacks permission to read a referenced Secret
- **THEN** that row shows "No permission to read Secret" and other rows still render

#### Scenario: Panel-level forbidden or not found
- **WHEN** reading the ConfigMap or Secret of the object panel returns k8s 403 or 404
- **THEN** the data section shows "No permission to read <Kind>" or "<Kind> not found" and the rest of the panel renders

#### Scenario: Other reveal failures
- **WHEN** a reveal fails as invalid or on transport
- **THEN** the row shows "Could not reveal this key." and no server message is shown
