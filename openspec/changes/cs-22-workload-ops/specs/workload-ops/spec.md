## ADDED Requirements

### Requirement: Rollout status and history
The system SHALL show the rollout status of apps/v1 Deployments, StatefulSets and DaemonSets with the semantics of `kubectl rollout status` (complete, in progress, stalled, paused, not tracked) using static messages that contain numbers only, and SHALL list their revision history (newest first, at most 50 revisions) built only from ReplicaSets or ControllerRevisions whose owner reference uid equals the workload uid. Image names and change-cause text SHALL be sanitized and length-capped. These reads SHALL send no write request, SHALL be size-capped and time-bounded, and SHALL never show a server message.

#### Scenario: Rollout in progress
- **WHEN** a Deployment has 3 desired replicas and 2 updated replicas
- **THEN** the status reads "Rolling out: 2 of 3 replicas updated"

#### Scenario: Foreign ReplicaSet
- **WHEN** a ReplicaSet with matching labels is owned by a different Deployment
- **THEN** it does not appear in the history

### Requirement: Rollout undo through the confirmed-mutation path
The system SHALL offer Undo for apps/v1 Deployments, StatefulSets and DaemonSets using the same prepare, server dry-run and single-use confirmation as other mutations. The undo SHALL replace only `spec.template` with the template of the chosen revision (without `pod-template-hash`), SHALL be bound to the reviewed object by a uid check, SHALL be refused without any dry-run when the revision does not exist, is not owned by the workload, or equals the current template, and SHALL be refused for a paused Deployment. Revision data from a StatefulSet or DaemonSet ControllerRevision SHALL be accepted only when it contains nothing but `spec.template`. Undo SHALL need Confirm only and SHALL NOT be reachable by an agent or by a keyboard shortcut.

#### Scenario: Undo to a previous revision
- **WHEN** the user confirms Undo to revision 2 of a Deployment
- **THEN** exactly the reviewed JSON patch is sent once and the Deployment's template equals revision 2's template

#### Scenario: Poisoned revision data
- **WHEN** a ControllerRevision's data also contains `spec.replicas`
- **THEN** prepare fails with a static error and nothing is sent

### Requirement: Node cordon and uncordon
The system SHALL offer Cordon and Uncordon for `v1` nodes only, as the single exception to the rule that cluster-scoped objects offer no mutation; Delete, Scale and Restart SHALL remain unavailable for nodes. Cordon and Uncordon SHALL run through the same prepare, dry-run and single-use confirmation, set `spec.unschedulable` with a uid check, be idempotent, and need Confirm only. Permissions SHALL be shown with a separate access matrix (patch nodes for cordon; patch nodes, list pods and create pods/eviction for drain), fail-open for display.

#### Scenario: Cordon a node
- **WHEN** the user confirms Cordon on node n1
- **THEN** `spec.unschedulable` becomes true and the dry-run did not change the node

#### Scenario: Node delete stays refused
- **WHEN** a Delete is requested for a node
- **THEN** the request is refused and nothing is sent

### Requirement: Reviewed, frozen, PDB-respecting node drain
The system SHALL offer Drain for nodes with a preview that lists every pod scheduled on the node (capped at 200) with its disposition: evict, skip (DaemonSet-owned, static/mirror, already terminating) or blocked (not managed by a controller, uses emptyDir), a server dry-run of the cordon and of every eviction, and a PodDisruptionBudget preview. Pods that are blocked SHALL prevent the confirmation until the user enables the matching explicit option (`force` for unmanaged pods, `deleteEmptydirData` for emptyDir pods), both of which default to off. Confirming SHALL cordon the node and then evict exactly the previewed pods, one at a time, with the Eviction API and a uid precondition; pods that appear later SHALL never be touched; the system SHALL NOT delete pods directly, force-delete, or uncordon. An eviction refused by a PodDisruptionBudget (429) SHALL be retried with bounded backoff until a deadline (default 300 s, at most 1800 s). The user SHALL be able to cancel; cancelling, a timeout, a failure or closing the window SHALL stop further evictions and leave the node cordoned. Drain SHALL always require typing `drain`, or `force drain` when any risk option is on, with no option to skip the typing. Progress and a per-pod result SHALL be shown, and server messages SHALL never be shown or logged.

#### Scenario: Preview with blockers
- **WHEN** the node runs an unmanaged pod and an emptyDir pod and no option is enabled
- **THEN** both pods are shown as blocked with the option that unblocks each, and Confirm is unavailable

#### Scenario: PDB blocks, then allows
- **WHEN** an eviction is refused with 429 twice and then accepted
- **THEN** the pod is retried with backoff and reported evicted after 3 attempts

#### Scenario: Cancel
- **WHEN** the user cancels while a PodDisruptionBudget blocks a pod
- **THEN** no further eviction is sent, the node stays cordoned, and the summary says so

#### Scenario: Pod set is frozen
- **WHEN** a new pod is scheduled onto the node after the preview
- **THEN** it is not evicted

### Requirement: No agent or keyboard path
Undo, Cordon, Uncordon and Drain SHALL be dispatched only from explicit buttons, SHALL be registered as mutating commands closed to agents, and SHALL have no keyboard shortcut.

#### Scenario: Agent request
- **WHEN** an agent source dispatches a drain command
- **THEN** it is refused as agent-forbidden before its arguments are read
