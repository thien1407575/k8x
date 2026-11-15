## ADDED Requirements

### Requirement: Scale and restart are bound to the reviewed object's uid
The system SHALL include the `metadata.uid` read at prepare time in the body of every scale and restart patch (dry-run and execute), so that an object deleted and recreated under the same name between review and confirm is refused by the API server (restart: HTTP 409, shown as the "object changed since it was reviewed" hint; scale subresource: HTTP 409 or 422 Invalid) and the new object is left untouched.

#### Scenario: Deployment recreated after review
- **WHEN** the user reviews a scale or restart of Deployment `api`, the Deployment is deleted and recreated, and the user confirms
- **THEN** the action is refused (restart: object-changed hint; scale: object-changed hint or Invalid) and the recreated Deployment keeps its replicas and annotations

### Requirement: YAML integers that do not fit 64 bits are rejected
The system SHALL reject, with the static message "number out of range" and without echoing the input, any YAML integer literal outside `i64::MIN ..= u64::MAX` instead of converting it to an approximate floating-point number. Integers inside that range SHALL be preserved exactly.

#### Scenario: Oversized integer typed in the editor
- **WHEN** the user types `n: 100000000000000000000` in the manifest editor and requests a dry-run
- **THEN** the editor shows "invalid manifest document: not valid YAML: number out of range (line L, column C)" and no request is sent

### Requirement: A typed filter with control characters is reported as a filter problem
The system SHALL report a typed or pasted filter that contains control or bidirectional characters with a message that names the filter, not a route: "filter contains control or bidirectional characters". Deep-link routes keep "route contains control or bidirectional characters".

#### Scenario: Pasted selector with an escape character
- **WHEN** the user pastes `-l app=a<ESC>b` into the filter bar
- **THEN** the filter bar shows "filter contains control or bidirectional characters" and the offending character is not echoed
