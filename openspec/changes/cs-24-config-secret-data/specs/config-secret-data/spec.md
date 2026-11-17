## ADDED Requirements

### Requirement: ConfigMap data view
The object panel SHALL show a ConfigMap's `data` as key/value pairs rendered as text, each value sanitized and capped at 64 KiB with a truncated flag. `binaryData` keys SHALL show only the key and byte size.

#### Scenario: ConfigMap values
- **WHEN** the user opens a ConfigMap with two data keys
- **THEN** both keys and their values are shown as text

#### Scenario: Oversized value
- **WHEN** a value exceeds 64 KiB
- **THEN** it is cut at the cap and marked truncated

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

#### Scenario: Agent attempt
- **WHEN** an agent tries to invoke the reveal command
- **THEN** it is refused as agent-forbidden

### Requirement: Re-masking
A revealed value SHALL be masked again when the panel closes, when another object is opened, and 30 seconds after reveal. Copy SHALL be enabled only for a revealed value.

#### Scenario: Timeout
- **WHEN** 30 seconds pass after a reveal
- **THEN** the value is masked again and Copy is disabled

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
