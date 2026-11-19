# CS-28 — UI/UX (DRAFT for the design gate; reuses CS-12 `ui-ux.md` layout, focus order and return rules)

Only the deltas to the CS-12 dialog are specified. Mockup: `mockup.html` (button states, variants A/B/C, Q3 notice); pending maintainer approval before 28-3 starts (D5 destructive-dialog rule).

## 1. ResourceActions (scope="cluster")
- Same placement as CS-12: ObjectInspector header and ResourceTable toolbar. Single button `Delete…`.
- Denied: disabled + red text `Not allowed: RBAC denies delete nodes` (no "in namespace").
- Protected: disabled + muted text `Protected: k8x does not delete system namespaces or system RBAC objects.` (`data-testid="resource-actions-protected"`), no access check, no pending state.

## 2. Dialog variant A — ordinary cluster-scoped object (e.g. StorageClass, user ClusterRole)
- Title `Delete <Kind> <name>?`; rows: `Cluster: <kube context>`, `Kind`, `Name`. No Namespace row; a line `Cluster-scoped object` replaces it.
- Typed phrase: `delete` (DECISIONS #40). Primary button `Delete`, destructive style, disabled until the phrase matches.

## 3. Dialog variant B — high-impact kinds (Namespace, CRD, Node, PV, webhooks, APIService, ClusterRole/Binding)
- Everything in A, plus a warning block (role=alert, warning icon, text not colour only) with the impact line:
  - namespace: `Deletes the namespace and everything inside it (workloads, services, secrets, volumes claims).`
  - crd: `Deletes this resource type and every custom resource of it in every namespace.`
  - node: `Removes the Node object. Pods on it are evicted and rescheduled; the machine itself is not touched.`
  - volume: `Deletes the PersistentVolume object. Data may be lost depending on its reclaim policy.`
  - webhook: `Removing an admission webhook changes what the API server accepts. It may also unblock or break workloads.`
  - apiService: `Removing an APIService can make an aggregated API (for example metrics) unavailable.`
  - accessControl: `Removing a role or binding can lock users or workloads out.`
- Typed phrase: `delete`, same as variant A (maintainer Q2 ruling 2026-11-19: "q2 có nhập nhưng chỉ nhập delete xác nhận"; DECISIONS #40 unchanged). Button label `Delete <Kind>` (`Delete CRD` for CustomResourceDefinition).
- Terminating namespace: the existing CS-12 "already terminating" note is shown.

## 4. Dialog variant C — protected refusal (not reachable from the UI button, which is disabled; shown if the backend refuses)
- Static message: `This object is protected and cannot be deleted from k8x.` No confirm button; Close only.

## 5. Focus and keyboard
Unchanged from CS-12: focus the phrase input on open, Esc closes, focus returns to the Delete… button, no shortcut triggers a mutation.

## 6. After deletion
Dialog shows `Deleted` (or `Terminating` for namespaces). If the deleted namespace was the window's pinned namespace (CS-27), reset to All namespaces with a one-line dismissible notice `Namespace <name> was deleted. Showing all namespaces.` (maintainer Q3 ruling 2026-11-19: "q3 đúng cho quay về all ns").
