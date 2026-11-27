# CS-48 — Feature: inspectors that show what the object really says

**Who:** anyone who opens a Role, a binding, an Ingress, a Certificate, a volume, a ServiceAccount, a Node, a Namespace or an Event in the right-hand Inspector.

**Today:** these kinds show only the list row's cells and a raw tree. A Role does not show its rules. A binding does not show who it grants access to. An Ingress does not show which host and path go to which Service. A Certificate shows labels beside the wrong values (for example "Age: letsencrypt"), no expiry date, and a grey dot when it is not ready. Volumes, claims and classes are plain words, not links. A Node has no Cordon or Drain in the Inspector. A Namespace cannot be chosen as the scope from its Inspector. An Event's object is plain text.

**After:**
- **Role / ClusterRole:** a Rules table (API group, resources, verbs); write verbs stand out.
- **RoleBinding / ClusterRoleBinding:** the role is a link; a Subjects table lists who is bound; ServiceAccount subjects are links.
- **Ingress:** a Rules table (host, path, backend); each Service backend is a link; TLS shows its secret.
- **Certificate:** each label beside its own value; a red "Not ready" badge and banner with the reason; a validity bar with Not before, Not after (in N days) and Renewal; issuer and secret are links.
- **PVC / PV / StorageClass:** volume, claim and class are links; the default class is marked; labels match across the three.
- **ServiceAccount:** its secrets and image-pull secrets are links.
- **Node:** a health badge; Cordon/Uncordon and Drain as icons (same confirm steps as today); the pods running on it.
- **Namespace:** one icon makes it the current namespace scope.
- **Event:** the object it is about is a link.

**Not in this change:** which pods use a volume, which bindings grant a ServiceAccount, and a Role's "Bound by" list (they need data the app does not read yet; see open question 1). Certificate "Renew now", Ingress "Open in browser", namespace resource counts. Workload kinds (CS-47).

**Safety unchanged:** read-only clusters still disable every write with a reason; Cordon, Uncordon and Drain need a confirm after a dry-run; Delete asks for typing `delete` and stays disabled with a reason for protected namespaces and cluster objects. Choosing a namespace scope changes only the view, never the cluster. Agents cannot switch cluster or context.
