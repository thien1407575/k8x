# Spec delta — kind-inspectors (CS-48)

## ADDED Requirements

### Requirement: Role rules table
The Inspector Overview of a Role or ClusterRole SHALL show a table of its rules with columns API group, Resources and Verbs, one row per rule, with write verbs visually distinct.

#### Scenario: Role with two rules
- **WHEN** Role `payments-reader` has two rules
- **THEN** the Overview shows a Rules table with two rows and the hint "2 rules"
- **AND** `update` and `patch` are marked as write verbs, `get` is not

#### Scenario: empty
- **WHEN** a Role has no rules
- **THEN** the table shows "No rules."

### Requirement: Binding subjects and role reference
The Inspector Overview of a RoleBinding or ClusterRoleBinding SHALL show the role reference as a link to the referenced Role or ClusterRole and a Subjects table (Kind, Name, Namespace). ServiceAccount subjects SHALL link to the ServiceAccount; User and Group subjects SHALL be plain text.

#### Scenario: ClusterRole reference
- **WHEN** a RoleBinding references ClusterRole `view`
- **THEN** the link opens ClusterRole `view` (cluster-scoped)

### Requirement: Ingress rules table
The Inspector Overview of an Ingress SHALL show a Rules table (Host, Path with path type, Backend). A Service backend SHALL link to the Service in the Ingress namespace. The default backend SHALL appear as a row under host `*`.

#### Scenario: two paths
- **WHEN** an Ingress has host `shop.example.com` with `/` and `/api`
- **THEN** two rows are shown and each Service backend is a link

### Requirement: Certificate overview and expiry
The Overview of a Certificate SHALL list every column of the list row in order, so that each label sits beside its own value. It SHALL show Ready with a semantic status colour (error for False), the issuer and secret as links, a validity bar, Not before, Not after (relative to now) and Renewal. When Ready is not True it SHALL show a banner with the condition reason and message, and the header badge SHALL read "Not ready".

#### Scenario: priority-1 columns
- **WHEN** the list hides the Issuer and Status columns and the user opens a Certificate
- **THEN** the Overview still shows Issuer and Status next to their own values and never "Age: letsencrypt"

#### Scenario: expiring
- **WHEN** Not after is 5 days away
- **THEN** the validity bar uses the warning tone and the badge reads "Expiring"

### Requirement: Storage links
The Overview of a PersistentVolumeClaim SHALL link its volume and storage class; a PersistentVolume SHALL link its claim (in the claim's namespace) and storage class; a StorageClass SHALL use the same labels as the PersistentVolume ("Reclaim policy", "Binding mode") and mark the default class.

#### Scenario: bound claim
- **WHEN** PVC `data` is bound to PV `pvc-1a2b`
- **THEN** Volume is a link that opens the PV

### Requirement: ServiceAccount secrets
The Overview of a ServiceAccount SHALL list its secrets and image pull secrets as links to the Secrets.

### Requirement: Node actions and health
The Inspector of a Node SHALL show a health badge (Ready, Cordoned, NotReady) and icon actions Cordon or Uncordon (by `spec.unschedulable`) and Drain. They SHALL use the existing Confirm-only flows after a dry-run and SHALL be disabled with a reason on a safe cluster or when access is denied. Delete SHALL remain only in the overflow menu, disabled with a reason for protected cluster objects. The Overview SHALL list the pods on the node.

#### Scenario: cordoned node
- **WHEN** a Node has `spec.unschedulable: true`
- **THEN** the actions are Uncordon and Drain, and the badge reads "Cordoned"

### Requirement: Namespace scope action
The Inspector of a Namespace SHALL offer an icon action that applies that namespace through the existing namespace-switch command (from a cluster-scoped inspector this opens a Pods tab pinned to it). It SHALL NOT call a mutation and SHALL be available on a safe cluster.

### Requirement: Event object link
The Overview of an Event SHALL show its involved object as a link when the kind resolves, plain text otherwise. An Event SHALL show Overview and YAML only and no Delete.

### Requirement: Safe presentation of cluster data
All strings in these blocks SHALL be sanitized and capped, rendered as text nodes only, and a malformed document SHALL produce an empty block, never an error.

#### Scenario: bidi text
- **WHEN** a resource name contains a bidirectional override character
- **THEN** the character is removed from the displayed text
