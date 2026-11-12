## ADDED Requirements

### Requirement: Read-only pod events
The system SHALL list the Kubernetes events of a pod through one read-only `GET` of `/api/v1/namespaces/<namespace>/events` with the field selector `involvedObject.kind=Pod,involvedObject.name=<pod>` and `limit=500`, after validating the namespace as a DNS-1123 label and the pod name as a DNS-1123 subdomain before any request. Sending the request and reading the body SHALL together be bounded by 10 seconds, and the body SHALL be read with a hard cap of 2 MiB. Errors SHALL be static and SHALL never contain the API server's response text. Events whose involved object is not that pod SHALL be discarded. The IPC command SHALL accept only the kind `Pod` in this change.

#### Scenario: Invalid name
- **WHEN** the namespace or pod name is not a valid DNS-1123 name (for example `p,involvedObject.kind=Secret`)
- **THEN** the call fails with a validation error naming the field and no request is sent

#### Scenario: Oversized or hung response
- **WHEN** the events body exceeds 2 MiB, or the server stops sending in the middle of the body
- **THEN** the call fails with the static reason `response too large` or `timeout` respectively

#### Scenario: Forbidden
- **WHEN** the user may not list events in the namespace
- **THEN** the call fails with a `Forbidden` error whose hint names the verb `list`, the resource `events` and the namespace, without the server message

### Requirement: Bounded, sanitized event fields
Each event SHALL carry its type (`Normal`, `Warning` or `Other`), reason, message, occurrence count (at least 1, from the event series when present), source (`component, host`, else the reporting component and instance), field path, first and last seen times and the ages derived from them at fetch time. Every string SHALL have zero-width and invisible format characters, control characters and bidi controls neutralised, URL credentials masked (`scheme://***@host`) and be capped in bytes with a visible truncation marker. At most the 100 newest events SHALL be returned, newest first, with a truncation flag when more existed.

#### Scenario: Repeated event
- **WHEN** an event occurred 12 times, first one hour ago and last two minutes ago
- **THEN** the inspector shows its age as `2m (x12 over 1h)`

#### Scenario: Credentials in an image pull error
- **WHEN** an event message contains `https://user:password@registry.example.com/app`
- **THEN** the message shows `https://***@registry.example.com/app`

### Requirement: Events section in the pod inspector
The pod inspector SHALL show an Events section once the describe snapshot is shown, listing events newest first with type, reason, age, source and message as plain text. A Warning SHALL be marked by text and icon, never by colour alone. While the first events load is pending the section SHALL show a loading line; an events error SHALL show the error and its own Retry without hiding the describe; an empty result SHALL explain that Kubernetes keeps events for about one hour by default; a truncated result SHALL say how many events are shown and that more exist. Refresh SHALL reload the describe and the events.

#### Scenario: Events cannot be listed
- **WHEN** the describe succeeds but listing events is forbidden
- **THEN** the describe stays visible and the Events section shows the error with a Retry that reloads only the events

#### Scenario: No events
- **WHEN** the pod has no events
- **THEN** the section shows `No events found — Kubernetes keeps events for about 1 hour by default.`
