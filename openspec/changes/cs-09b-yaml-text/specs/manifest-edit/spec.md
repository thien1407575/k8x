## ADDED Requirements

### Requirement: Manifest text is YAML
The system SHALL show an object's manifest, the dry-run `live`/`result` texts and the applied result as YAML text (`format: "yaml"`), with the same normalization and Secret masking as before. Bidirectional, invisible and control characters SHALL appear as visible escapes inside double-quoted YAML scalars (never raw, never as plain or block scalars) and parsing the shown text SHALL give back exactly the object that was rendered. The request sent to the API server SHALL remain a JSON body re-serialized from the parsed edited text.

#### Scenario: View a ConfigMap
- **WHEN** the user opens the manifest of a ConfigMap
- **THEN** the editor shows YAML such as `kind: ConfigMap` and `data:` with `mode: blue`, without managed fields

#### Scenario: Trojan-source value
- **WHEN** a label value contains U+202E
- **THEN** the YAML shows the escape `\u202e` inside a double-quoted value, never the raw character

### Requirement: Edited YAML is parsed within strict limits
The system SHALL accept an edited document only when its text is at most 1 MiB (checked before parsing), it is exactly one YAML document whose top level is a mapping, its nesting is at most 64 levels and it has at most 500 000 nodes. Anchors, aliases, merge keys (`<<`), duplicate keys and custom tags SHALL be rejected; `on`/`yes` SHALL stay strings, `0644` SHALL read as 420 (like kubectl) and a `!!binary` value SHALL never be decoded. A parse error SHALL name only a static reason and `line L, column C`, never any part of the input.

#### Scenario: Alias bomb
- **WHEN** the edited text is a roughly 1 KiB billion-laughs document
- **THEN** it is rejected at the first anchor with a message saying anchors are not supported, using a few KiB of memory and no noticeable time

#### Scenario: Two documents
- **WHEN** the edited text contains `---` followed by a second document
- **THEN** the dry-run is refused with a message saying exactly one YAML document is allowed, and nothing is sent to the API server
