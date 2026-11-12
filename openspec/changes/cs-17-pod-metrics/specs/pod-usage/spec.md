## ADDED Requirements

### Requirement: Pod usage joined with requests and limits
The system SHALL report, for one pod, the current CPU (millicores) and memory working set (bytes) of each main container and each native sidecar container as read from `metrics.k8s.io` (metrics-server), next to the container's requests and limits read from the pod spec, and SHALL compute `% of request` and `% of limit` as two separate figures. Plain init containers and ephemeral containers SHALL NOT be listed or counted. A pod total SHALL sum the usage of the listed containers present in the sample, the requests of the listed containers that declare one, and the limits only when every listed container declares one.

#### Scenario: Pod with a sidecar
- **WHEN** the user asks for the usage of a running pod with two containers and one native sidecar that metrics-server has sampled
- **THEN** three rows are returned (main containers first, then the sidecar labelled `sidecar`), each with usage, request, limit, `% of request` and `% of limit`, plus a pod total

#### Scenario: Container without a limit
- **WHEN** one listed container has no CPU limit
- **THEN** that container's CPU `% of limit` is absent, the pod total has no CPU limit, and the UI shows "no limit" instead of a percentage

### Requirement: Every usage number is labelled with its source and sample time
The system SHALL label every usage figure with the source `metrics-server`, the sample window and the sample age, and SHALL label memory as working set. Requests and limits come from the pod spec and SHALL never be mixed with usage in one number.

#### Scenario: Sample label
- **WHEN** the metrics-server sample is 12 seconds old with a 30-second window
- **THEN** the usage is labelled `metrics-server · 30s window · 12s ago`

### Requirement: Missing metrics are explained, never shown as zero
When usage cannot be shown, the system SHALL show `—` with a reason and an actionable hint, and SHALL keep showing requests and limits from the pod spec. Reasons SHALL distinguish: metrics API not available (metrics-server missing or not ready), no permission on `metrics.k8s.io`, pod too new (started less than 90 seconds ago), pod not running, no sample, sample older than 5 minutes, timeout, response too large, invalid response, and other failures. A metrics failure SHALL NOT fail the request for the pod.

#### Scenario: metrics-server not installed
- **WHEN** the cluster does not serve `metrics.k8s.io`
- **THEN** usage cells show `—` with "metrics-server not available" and a hint to install metrics-server, and requests/limits are still shown

#### Scenario: RBAC forbids metrics
- **WHEN** the user may read pods but gets 403 on `metrics.k8s.io`
- **THEN** usage shows `—` with "no permission for metrics.k8s.io" and an RBAC hint naming `metrics.k8s.io`

#### Scenario: Pod just started
- **WHEN** metrics-server has no sample for a pod that started 60 seconds ago
- **THEN** usage shows `—` with "pod too new — first sample pending"

### Requirement: Usage columns in the pods table
The system SHALL provide CPU and memory usage totals for the pods of the current namespace (or all namespaces) for optional table columns whose header names the source, with a tooltip of usage, source, window and sample age; pods without a sample SHALL show `—` with the reason in the tooltip.

#### Scenario: Namespace without metrics-server
- **WHEN** the table asks for usage and the metrics API is not available
- **THEN** the request succeeds with an unavailable state and no items, and every usage cell shows `—`

### Requirement: Bounded, read-only metrics access
The system SHALL only issue read-only GET requests, SHALL validate namespace and pod names before any request, SHALL cap response bodies (256 KiB per pod, 8 MiB per list), list items (2,000) and container rows (64), SHALL parse quantities with overflow-safe integer arithmetic, SHALL bound each request with a 10-second timeout, and SHALL never echo or log response bodies. Refreshing SHALL be request/response driven by the UI, at most one request in flight, no faster than every 15 seconds automatically and every second manually, and SHALL stop when the view unmounts or the cluster disconnects.

#### Scenario: Invalid name
- **WHEN** the namespace argument is `default/secrets?`
- **THEN** the call fails with a validation error naming `namespace` and no request is sent

#### Scenario: Oversized response
- **WHEN** metrics-server returns a body larger than 256 KiB for one pod
- **THEN** reading stops at the cap and the usage is unavailable with reason "metrics response too large"
