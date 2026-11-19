# CS-28 — Feature: delete cluster-scoped objects

## User story
As a cluster admin I open a Namespace, CRD, Node, PV, webhook or ClusterRole in the Inspector (or select it in a table), press Delete…, see what I am about to remove and the blast radius, confirm, and k8x deletes exactly that object on the window's cluster.

## Behaviour
1. Entry points: ObjectInspector header and table toolbar (CS-21), via `ResourceActions scope="cluster"`. The command palette does NOT offer delete for cluster-scoped objects.
2. Only Delete… is offered. Never Scale, Restart or Force delete.
3. Protected objects (system namespaces, `cluster-admin`, `system:*` RBAC) show a disabled Delete… with a static "Protected" reason; nothing is sent.
4. RBAC check (SelfSubjectAccessReview, no namespace): denied -> disabled with "Not allowed: RBAC denies delete <resource>"; unknown -> enabled with the "could not check permissions" note.
5. Press Delete… -> k8x reads the object, runs a server dry-run, and opens the dialog. Dialog names the kube context, kind and name (no namespace row) and an impact warning for the kind (Namespace: removes everything inside; CRD: removes every custom resource of this kind; Node: removes the Node object, pods are rescheduled; PV: data may be lost depending on reclaim policy; webhook / APIService / RBAC: may block or break cluster API traffic or access).
6. Confirm (typed phrase per ruling Q2) -> exactly the reviewed request is sent once with a uid precondition; the dialog reports Deleted or Terminating.
7. Errors are static (forbidden, conflict "object changed since reviewed", not found, timeout); server text is never shown.

## Non-goals
Namespace content counts, palette delete of cluster-scoped objects, bulk delete, agent/MCP delete.
