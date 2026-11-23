## MODIFIED Requirements

### Requirement: Permission-aware mutation actions
The system SHALL offer Delete for any namespaced object, Scale for apps/v1 Deployments, StatefulSets and ReplicaSets, and Restart for apps/v1 Deployments, StatefulSets and DaemonSets. For cluster-scoped objects the system SHALL offer Delete only, and only when API discovery proves the resource is cluster-scoped, current and deletable. Before enabling an action the system SHALL ask the API server (SelfSubjectAccessReview) whether the current identity may perform the exact verb, resource, subresource, namespace (omitted for cluster-scoped) and name. A denied action SHALL stay visible, disabled, with a static reason naming the verb and resource (and namespace when namespaced). When the review cannot be evaluated the action SHALL stay enabled with a note that permissions could not be checked.

#### Scenario: Cluster-scoped delete offered
- **WHEN** the user opens the inspector of a Node or a Namespace they may delete
- **THEN** Delete… is offered and Scale and Restart are not

#### Scenario: Denied cluster-scoped delete
- **WHEN** RBAC denies deleting the selected Node
- **THEN** Delete… is disabled and reads "Not allowed: RBAC denies delete nodes"

## ADDED Requirements

### Requirement: Protected cluster-scoped objects
The system SHALL refuse to delete the namespaces default, kube-system, kube-public and kube-node-lease, and ClusterRoles and ClusterRoleBindings named cluster-admin or beginning with system:, before sending any request and without an override.

#### Scenario: Protected namespace
- **WHEN** the selected object is the Namespace kube-system
- **THEN** Delete… is disabled with the text "Protected: k8x does not delete system namespaces or system RBAC objects." and no request is sent

### Requirement: Cluster-scoped scope proof
The system SHALL treat an object as cluster-scoped only when the window's API discovery lists its exact group, version and resource as cluster-scoped with the delete verb and not stale. A missing namespace on a namespaced kind, an unknown or stale resource, or an object returned with a namespace SHALL be refused before any dry-run.

#### Scenario: Namespaced kind without namespace
- **WHEN** a delete is requested for a Pod with no namespace
- **THEN** it is refused naming `namespace` and no request is sent

### Requirement: High-impact delete confirmation
Deleting a Namespace, CustomResourceDefinition, Node, PersistentVolume, webhook configuration, APIService, ClusterRole or ClusterRoleBinding SHALL show an impact warning for that kind in the confirmation. The confirmation SHALL name the kube context, kind and name and SHALL require typing `delete`, the same confirmation text as every delete (DECISIONS #40, Q2 ruling).

#### Scenario: Delete a namespace
- **WHEN** the user deletes the Namespace scratch and confirms
- **THEN** a server dry-run ran first, the delete carries the uid precondition, and the dialog reports the namespace as deleted or terminating
