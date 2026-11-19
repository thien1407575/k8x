# CS-28 — Delete for cluster-scoped resources

## Why
CS-12 ships Delete/Scale/Restart for namespaced objects only; cluster-scoped objects (Namespace, Node, CRD, ClusterRole, PV, webhooks) are refused by design (CS-12 spec "Cluster-scoped object"). CS-21 made them browsable (nav + inspector), so users now see an object they cannot clean up. Namespace and CRD deletion are everyday cluster-admin tasks, but also the highest blast radius in Kubernetes: a Namespace delete cascades to everything inside, a CRD delete removes every custom resource of that kind.

## What changes
- A **parallel, additive** backend path `MutationSession::prepare_cluster_scoped` (Delete only) that shares the CS-12 ticket store, so `execute` is unchanged. Scope is **proven from discovery** (`ClusterScopeProof`), never trusted from a missing `namespace`.
- A **protected list** refused with zero requests: namespaces `default`, `kube-system`, `kube-public`, `kube-node-lease`; ClusterRole/ClusterRoleBinding `cluster-admin` and `system:*`.
- SelfSubjectAccessReview for delete without a `namespace` attribute.
- UI: `ResourceActions scope="cluster"` (Delete… only) in the ObjectInspector and table toolbar; dialog gets cluster-scope copy and impact warnings; high-impact kinds require typing the object name (needs a maintainer ruling, design Q2).

## Out of scope
Scale/restart/force delete for cluster-scoped objects; palette `resource.delete` for cluster-scoped objects (stays closed); namespace content counts in the dialog; any agent/MCP path (mutations stay `agentAllowed:false`); new IPC commands, new wire fields, `bindings.ts` changes; new dependencies.

## Impact
Zone B (k8x-kube, k8x-app glue), Zone C (ui). One small Zone A docs line (28-5). Existing CS-12 tests stay green and untouched.
