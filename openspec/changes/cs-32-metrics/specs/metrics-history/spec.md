# Spec delta — metrics-history (CS-32)

## ADDED Requirements

### Requirement: History comes only from Prometheus, labelled, and never mixed with current usage
The pod Inspector SHALL offer a History section whose series come exclusively from Prometheus, labelled with the source, the rate window, the time window and the step. History numbers SHALL never be merged into, or substituted for, the metrics-server figures of the Usage section.

#### Scenario: chart with source label
- WHEN the user selects the `1h` window for a pod whose Prometheus returns CPU series
- THEN a chart with one line per container is drawn and the caption reads `prometheus · rate[5m] · 1 h · step 15 s`

#### Scenario: current usage untouched
- WHEN the History section is shown
- THEN the Usage section still shows its metrics-server numbers unchanged, each labelled `metrics-server`

### Requirement: Prometheus is reached only through the API-server service proxy of the pinned context
k8x SHALL query Prometheus only via `GET /api/v1/namespaces/{ns}/services/{svc}:{port}/proxy/api/v1/query_range` of the window's pinned cluster connection. It SHALL NOT accept a URL, a scheme, a host, a path, raw PromQL or a time range from the webview, and SHALL NOT request any other upstream path.

#### Scenario: target grammar
- WHEN the target is anything other than `namespace/service:port` (DNS-1123 namespace, DNS-1035 service, numeric or IANA port)
- THEN it is rejected before any request with a static message naming `target` that does not echo the input

#### Scenario: fixed path
- WHEN history is fetched
- THEN exactly one request is sent and its path ends in `/proxy/api/v1/query_range` with the four parameters `query`, `start`, `end`, `step`

#### Scenario: agents cannot set the target
- WHEN an agent-allowed command is invoked
- THEN none of them accepts or reveals a Prometheus target

### Requirement: PromQL is built from fixed templates with validated values only
The system SHALL build PromQL only from fixed templates for CPU usage, memory working set and CPU throttling, interpolating a namespace and pod names only after DNS-1123 validation, using an exact matcher for one pod and an escaped, anchored alternation (at most 32 names) for several, and excluding the pod-level (`container=""`) and pause (`container="POD"`) series. The PromQL actually sent SHALL be shown and copyable.

#### Scenario: hostile label value
- WHEN a pod name contains `"`, `\`, `|`, `{`, a newline or a regex wildcard
- THEN the request is rejected before any request with a message naming `pod`

#### Scenario: range and step are computed by the backend
- WHEN a window of `15m`, `1h`, `6h` or `24h` is chosen
- THEN the backend computes `start`/`end`/`step` with step ≥ 15 s and at most 1500 points per series

### Requirement: Prometheus responses are untrusted and bounded
The system SHALL read at most a fixed number of bytes, decode the response with typed capped decoding (no untyped JSON walk), keep at most 8 series and 1500 points per series, read only the `container` label (validated), drop points outside the requested window, and turn non-finite or unparseable values into gaps. It SHALL never read or show Prometheus error text, warnings or labels, and SHALL never log URLs, PromQL, names, bodies or values.

#### Scenario: gaps are not zeros
- WHEN a sample value is `NaN`, `+Inf` or not a number
- THEN the chart shows a gap at that time, never `0`

#### Scenario: hostile body
- WHEN the body is over the cap, undecodable, not a `matrix` or reports `status: error`
- THEN the History section reports `unavailable` with a static reason and hint, and no server text reaches the UI or logs

### Requirement: Missing history is explained, not zero
When Prometheus cannot be reached or has nothing to draw, the History section SHALL show `—` with a reason and a fix (RBAC for `services/proxy`, unknown service, no endpoints, rejected query, no data, timeout, too large, invalid response), never an empty or zero chart.

#### Scenario: forbidden
- WHEN the API server answers 403 for the proxy request
- THEN the section reads `—` with a hint naming `services/proxy` RBAC

#### Scenario: no data
- WHEN Prometheus succeeds but returns no series for the pod
- THEN the section reads `—` with the `noData` reason

### Requirement: CPU throttling is a Prometheus-only indicator with a limit precondition
The History section SHALL offer a CPU throttling ratio (`container_cpu_cfs_throttled_periods_total / container_cpu_cfs_periods_total`, `rate[5m]`) per container, shown beside but never merged with the metrics-server CPU figure. A container without a CPU limit SHALL show `no CPU limit — n/a` instead of a chart.

#### Scenario: limited container
- WHEN a container has a CPU limit and Prometheus returns the ratio
- THEN a throttling row shows the latest value and a chart labelled `prometheus · rate[5m]`

#### Scenario: unlimited container
- WHEN a container has no CPU limit
- THEN its throttling row reads `no CPU limit — n/a`

### Requirement: The Prometheus target is session-only
The chosen target SHALL live only in the window's in-memory session state per cluster; it SHALL NOT be written to disk, `localStorage` or the settings store by this change.

#### Scenario: restart
- WHEN the app window is reloaded
- THEN the target must be selected again (discovery or manual entry)
