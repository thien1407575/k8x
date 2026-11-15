## ADDED Requirements

### Requirement: Permission-aware mutation actions
The system SHALL offer Delete for any namespaced object, Scale for apps/v1 Deployments, StatefulSets and ReplicaSets, and Restart for apps/v1 Deployments, StatefulSets and DaemonSets, and SHALL offer no mutation for cluster-scoped objects. Before enabling an action the system SHALL ask the API server (SelfSubjectAccessReview) whether the current identity may perform the exact verb, resource, subresource, namespace and name, over the window's existing cluster connection. A denied action SHALL stay visible, disabled, with a static reason naming the verb, resource and namespace. When the review cannot be evaluated the action SHALL stay enabled with a note that permissions could not be checked (the API server still authorizes the request).

#### Scenario: Denied delete
- **WHEN** the user opens the inspector of a pod they may not delete
- **THEN** the Delete button is disabled and reads "Not allowed: RBAC denies delete pods in namespace <ns>"

#### Scenario: Cluster-scoped object
- **WHEN** the selected object is a Node or a Namespace
- **THEN** no Delete, Scale or Restart action is offered and no request is sent

### Requirement: Reviewed, confirmed mutations
Every mutation SHALL first read the object (size-capped) and run a server-side dry-run of the exact request to be sent; only a successful dry-run SHALL lead to a confirmation that names the kube context, namespace, kind and name as plain text and lists the blast radius. Confirming SHALL send exactly the reviewed request once, using a single-use confirmation bound to the window, cluster and connection and valid for 120 seconds. Delete SHALL carry a uid precondition so that a same-name object recreated after the review is not deleted. Delete, and scale to zero replicas, SHALL require typing the object name exactly. No keyboard shortcut SHALL trigger a mutation, and no agent path SHALL reach these commands.

#### Scenario: Delete a pod
- **WHEN** the user presses Delete… on a pod, types its name and confirms
- **THEN** the pod is deleted (or shown as terminating) on the window's cluster and the dialog reports "Deleted"

#### Scenario: Object recreated after review
- **WHEN** the reviewed object is deleted and recreated with the same name before the user confirms
- **THEN** the delete is refused with "the object changed since it was reviewed … — review again" and the new object remains

#### Scenario: Scale a deployment
- **WHEN** the user enters 2 replicas for a Deployment with 1 replica, reviews and confirms
- **THEN** the dialog showed "from 1 to 2 replicas" and the Deployment's `spec.replicas` becomes 2

#### Scenario: Restart a deployment
- **WHEN** the user confirms Restart on a Deployment that is not paused
- **THEN** the pod template annotation `kubectl.kubernetes.io/restartedAt` is set and a new rollout starts; a paused Deployment is refused with a message mentioning "paused"

#### Scenario: Stale confirmation
- **WHEN** the window reloads, the cluster disconnects or reconnects, or 120 seconds pass before Confirm
- **THEN** the confirmation is refused with a static message and nothing is sent

### Requirement: Mutation error hygiene
Mutation errors SHALL be static or token-based: a 403 names the verb, resource and namespace; a 409 says the object changed since review; a 422 reports reason `Invalid`; the server's message, request URL, tokens and object content SHALL never be shown or logged. Responses SHALL be size-capped (object read 4 MiB, error bodies 64 KiB, access reviews 64 KiB) and every request SHALL be bounded by a timeout.

#### Scenario: Forbidden at dry-run
- **WHEN** the API server rejects the dry-run with 403
- **THEN** the dialog shows "Forbidden — check RBAC: your user needs `delete` on `pods` in namespace `<ns>` …" and no Confirm button
