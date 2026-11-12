## ADDED Requirements

### Requirement: Aggregated API discovery per cluster
The system SHALL discover every API resource type of a connected cluster, built-in and CRD, with at most two read-only requests (`/api`, `/apis`) using aggregated discovery, returning group, version, plural, kind, singular, scope, verbs, short names, categories and preferred-version flag. Entries with invalid Kubernetes names SHALL be dropped and counted, never forwarded.

#### Scenario: Discover a cluster with CRDs
- **WHEN** the UI asks for the resource types of a connected cluster that has CRDs installed
- **THEN** built-in and CRD resource types are returned in one list, each with its scope and short names, without listing or counting any object

#### Scenario: Unavailable aggregated API
- **WHEN** an aggregated API (for example `metrics.k8s.io`) is unavailable
- **THEN** its resources are still listed and its group/version is reported as stale

#### Scenario: Legacy server
- **WHEN** the API server does not serve aggregated discovery
- **THEN** discovery fails with "aggregated discovery unsupported" and an actionable hint

### Requirement: Discovery cache per connection
The system SHALL cache discovery per cluster connection for 5 minutes and SHALL refetch it on demand, after a reconnect, or once when a requested resource type is missing from the cached result.

#### Scenario: Cached discovery
- **WHEN** discovery is requested again within 5 minutes for the same connection
- **THEN** no request is sent to the API server

#### Scenario: Reconnect or refresh
- **WHEN** the cluster was reconnected in between, or `refresh` is requested
- **THEN** discovery is fetched again

### Requirement: Generic resource table through the server-side Table API
The system SHALL list any listable resource type as a table rendered by the API server (printer columns, including CRD `additionalPrinterColumns`), at most 500 rows per page with a continue token, without downloading full objects. The type MUST exist in discovery with the `list` verb and its scope SHALL come from discovery.

#### Scenario: Open a CRD table
- **WHEN** the UI lists `certificates.cert-manager.io` in namespace `shop`
- **THEN** the page carries the CRD's printer columns (with priority for wide view) and one row per certificate, and a continue token when more rows exist

#### Scenario: Unknown or non-listable type
- **WHEN** the requested group/version/resource is not in discovery, or has no `list` verb
- **THEN** no request is sent and the error says the resource type was not found (refresh the resource list) or does not support list

#### Scenario: Table not supported
- **WHEN** the API serving the type does not support the Table format
- **THEN** the error says the table is not supported and suggests `kubectl get`, and no full objects are read

### Requirement: Table rows carry identity and sanitized text only
Only uid, name, namespace, resource version and creation time SHALL be kept from row metadata. Cell, column and name text SHALL have control and bidirectional characters neutralized and SHALL be capped (cells 256 characters).

#### Scenario: Secrets never leak through metadata
- **WHEN** a Secret table row's metadata carries labels, annotations (including `last-applied-configuration`) or managed fields
- **THEN** none of them appear in the page sent to the UI

### Requirement: Bounded, read-only and sanitized errors
Every discovery or table response SHALL be read with GET only, a 16 MiB size cap and a timeout (15 s discovery, 30 s per page); every error SHALL carry a static reason and hint without server text, selectors or continue tokens.

#### Scenario: Oversized response
- **WHEN** a discovery document or table page exceeds 16 MiB
- **THEN** the request fails with "response too large" and a hint to narrow the request

### Requirement: Kind index and search for the UI
The UI library SHALL search preferred, listable resource types by kind, plural, singular, short name and group (exact, then prefix, group, substring; built-in first on ties) in under 50 ms per query for 3 000 types, and SHALL resolve kubectl tokens (`po`, `deployments.apps`, `certificates.v1.example.io`, `apps/v1/deployments`).

#### Scenario: Ambiguous kind
- **WHEN** two CRDs from different groups both define `Certificate`
- **THEN** both are returned for `certificates`, labeled `Certificate (cert-manager.io)` and `Certificate (example.io)`
