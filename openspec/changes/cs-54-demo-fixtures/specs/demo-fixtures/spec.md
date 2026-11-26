# Spec delta — demo fixtures (CS-54)

## ADDED Requirements

### Requirement: Demo mode is explicit and never leaks into a real build
Every demo fixture behaviour SHALL be active only when `isMockMode()` AND `VITE_K8X_DEMO` is `"1"` or `"true"`. A Tauri build SHALL always use real IPC, even when `VITE_K8X_DEMO` is set. Plain mock mode (flag unset) SHALL keep its existing pinned behaviour, including the `*_NEEDS_DESKTOP` rejections.
#### Scenario: flag unset in mock mode
- WHEN `prepareMutation` is called in mock mode without the flag
- THEN it rejects with `MUTATION_NEEDS_DESKTOP`
#### Scenario: Tauri build with the flag
- WHEN `__TAURI_INTERNALS__` exists and the flag is set
- THEN `prepareMutation` calls `commands.resourceMutationPrepare`

### Requirement: Created and Age agree on any day
For every demo row with `createdAt`, the Age cell SHALL equal the kubectl-style age of `createdAt` against the current clock, and the manifest `metadata.creationTimestamp` SHALL equal the row `createdAt`.
#### Scenario: demo opened two weeks after the fixture anchor
- WHEN the clock is 14 days past the anchor
- THEN Overview Age and Metadata Created show the same age for every row, including Nodes and Namespaces

### Requirement: A pod is one story
For a demo pod, the list Ready fraction, the inspector containers (main/init, ready, restarts), `podContainers`, raw JSON containers/podIP/ownerReferences and the Environment section SHALL describe the same containers.
#### Scenario: checkout-api-7d9f8b6c4-x2k9p
- THEN list Ready is `1/2`, containers are `api` and `istio-proxy` (main) and `migrate` (init), Environment contains only those containers, and podIP is identical in describe and raw JSON

### Requirement: Owner chains and topology
Demo Deployments SHALL own ReplicaSets which own Pods (`ownerReferences`), and `topologyGet` SHALL return `owns` edges Deployment → ReplicaSet → Pod with worst-of health.
#### Scenario: degraded Deployment
- WHEN the root is Deployment `payments-gateway`
- THEN the graph has a ReplicaSet and ≥ 1 Pod node, the root health is not `unknown`, and a CrashLoopBackOff pod is `bad`

### Requirement: Kind matrix
The demo SHALL contain at least one object per kind of the Phase 4 critique §1, including a degraded Deployment (ready < desired, `ProgressDeadlineExceeded`), a Certificate with Ready=False and a message, a cordoned Node (`SchedulingDisabled`, `spec.unschedulable`), ≥ 3 Nodes, and Helm releases in `deployed` and `failed` state. Names featured in `phase4-v1.html` SHALL be used verbatim.

### Requirement: Demo success paths are simulated, single-use and labelled
In demo mode, mutation prepare/execute, workload cordon/uncordon/drain, multi-document dry-run/apply, port-forward, terminal and Helm prepare/execute SHALL succeed against fixtures without any IPC. An execute/apply SHALL accept only an unspent, unexpired confirm id issued by the matching prepare/dry-run; a target that is not a demo object SHALL be rejected as not found. Simulated terminal output and forward ids SHALL be recognisably demo; a terminal SHALL execute nothing.
#### Scenario: replay
- WHEN `executeMutation` is called twice with the same `confirmId`
- THEN the second call rejects

### Requirement: Demo context is not a safe cluster
Under the demo flag the current context SHALL be `kiri-dev`, SHALL NOT match prod/prd naming, SHALL be reported unsafe by `safeClusterList`, and its resource tables SHALL resolve. Writes SHALL therefore not be disabled by #55 in the demo.

### Requirement: No secret-shaped data
No demo output (tables, manifests, events, env, helm, discovery) SHALL contain a JWT-, PEM-, AWS-key- or GitHub-token-shaped string, or a base64 run of ≥ 48 characters. Secret values SHALL stay `<masked>`; revealed values only as `K8X-FAKE-MARKER-*`.
