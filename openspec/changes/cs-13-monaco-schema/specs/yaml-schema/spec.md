## ADDED Requirements

### Requirement: The YAML editor validates and completes against the cluster schema
The system SHALL load the OpenAPI v3 schema of the edited kind from the window's bound cluster when a manifest editor opens, and the editor SHALL show validation markers, field completion and field documentation from it, including for CRDs. The schema SHALL be advisory: it SHALL NOT block Review or Apply; the server-side dry-run SHALL remain authoritative.

#### Scenario: Built-in kind
- **WHEN** the user opens the YAML of a Deployment and types `spec.rep`
- **THEN** completion offers `replicas`, and a string value for `replicas` shows a validation marker

#### Scenario: Custom resource
- **WHEN** the user opens the YAML of an instance of a CRD that publishes an OpenAPI schema
- **THEN** its fields complete and validate from that CRD's schema

#### Scenario: Schema does not block apply
- **WHEN** the editor shows a validation marker and the user presses Review
- **THEN** the dry-run runs and the server's verdict is shown

### Requirement: Schema failure never blocks editing
The system SHALL show a schema status (loading, loaded, CRD, unavailable, too large) and SHALL keep the editor fully editable when the schema is unavailable, forbidden, timed out, absent (server without OpenAPI v3) or too large.

#### Scenario: Unavailable
- **WHEN** the cluster has no schema for the kind
- **THEN** the chip reads "Schema unavailable", the editor still edits and the dry-run still works

#### Scenario: Too large
- **WHEN** the converted schema exceeds the caps
- **THEN** the chip reads "Schema too large - validation off" and no markers or completions come from a schema

### Requirement: Cluster-served schemas are treated as untrusted data
The system SHALL convert the served schema into an allowlisted, size-bounded, self-contained document in Rust before it reaches the UI: only local `#/definitions/` references, no remote reference, `$id` or `$schema`, descriptions as bounded plain text without URLs or markup, over-long patterns and large enums dropped, caps on depth, definitions, properties and bytes. The editor SHALL NOT fetch remote schemas.

#### Scenario: Hostile CRD
- **WHEN** a CRD schema contains a remote `$ref`, a markdown link description and a 10 000-character pattern
- **THEN** the editor schema contains none of them and the editor still works

### Requirement: Secrets keep their masking
The system SHALL NOT request or apply a schema for Secrets; the Secret view SHALL stay masked and read-only.

#### Scenario: Secret
- **WHEN** the user opens a Secret
- **THEN** no schema request is made and the editor is read-only with masked values

### Requirement: Monaco loads lazily with a text fallback
The system SHALL load the Monaco editor only when a manifest editor is first opened and SHALL fall back to a plain text area when Monaco cannot run.

#### Scenario: First open
- **WHEN** the application starts
- **THEN** no Monaco code is loaded until a manifest editor opens
