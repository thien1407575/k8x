# Spec delta — node-usage (CS-29a)

## ADDED Requirements

### Requirement: Node usage shows its source and never invents numbers
The Nodes list SHALL show current CPU and memory per node from metrics-server, as usage and as a percentage of allocatable, labelled with the source and sample age. A missing, stale or forbidden sample SHALL render `—` with a reason, never `0`.

#### Scenario: metrics available
- WHEN metrics-server returns a fresh sample for node `n1` (500m of 2 allocatable cores)
- THEN the CPU cell reads `500m · 25%` with a title naming `metrics-server`, the window and the age

#### Scenario: no sample or no metrics-server
- WHEN a node has no sample, or `metrics.k8s.io` is not served, or access is forbidden
- THEN the cells read `—`, the title carries the reason, and the node row is still listed

#### Scenario: over-allocation is not clamped
- WHEN usage is 1500m on 1 allocatable core
- THEN the percentage reads `150%`

### Requirement: Usage columns are sortable ("top")
CPU and memory columns of the Nodes and Pods tables SHALL sort numerically on the raw value; rows without a number SHALL sort last in both directions.

#### Scenario: top pods by CPU
- WHEN the user runs `view.topPods`
- THEN the Pods list opens sorted by CPU descending

### Requirement: Node metrics reads are bounded
The node metrics request SHALL cap the response body and item count, time out, validate names, and never log bodies, names or quantities.

#### Scenario: oversized or hostile body
- WHEN the body exceeds the cap or contains forged values
- THEN the list reports `unavailable` with a static reason and no server text reaches the UI or logs
