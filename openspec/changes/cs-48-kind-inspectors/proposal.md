# CS-48 — Kind inspectors: RBAC, Network, Storage, Certificate, cluster-scoped

Phase 4 (approved 2026-11-26). Zone C, UI only. Builds on CS-46 (merged: frame + `inspectorModelOf`). CS-47 (workload kinds) runs in parallel: this change does not touch Deployment/DaemonSet/StatefulSet/Job/CronJob/Pod inspectors.

Sources: critique §1 rows (RBAC, Network, Storage, Certificate, cluster-scoped) and §2 P1 #4–6; mockup `phase4-v1.html` (Inspector=Role/RoleBinding/Ingress/Certificate/Node/Namespace/Event).

## Problem (verified against the code at `234ee9d`)

| # | Symptom | Root cause in code |
|---|---|---|
| 1 | Role/ClusterRole show no rules | `genericSections` reads only `spec`/`status` (`objectSections.ts`); `rules` is top-level |
| 2 | RoleBinding/ClusterRoleBinding show no subjects; roleRef is text | same: `subjects`/`roleRef` are top-level; Overview copies the table cell `Role/payments-reader` as text |
| 3 | Ingress has no rules table | rules live in `spec.rules` but only appear in the generic tree, with no host→path→service rows and no link |
| 4 | Certificate Overview misaligned ("Age: letsencrypt", Issuer/Status dropped) | `ResourceTable` passes `renderedColumns` (priority-0 subset, user order) as the snapshot columns, but `row.cells` is the **full** row. `overviewRows` pairs them by index. Every kind with priority-1 columns is affected; Certificate is the visible case |
| 5 | Certificate: no `notAfter`/renewal; Ready=False is a grey dot | no cert block; the badge is not passed to the model |
| 6 | PVC/PV/StorageClass refs are text; no "used by" | Overview text only |
| 7 | ServiceAccount: no bindings, no pods using it | nothing loads them |
| 8 | Node has no Cordon/Drain in the Inspector; no pods list. Namespace has no "use as scope". Event `Object` is text | model has no ids for these; no body block |

Already fixed by CS-46 (dropped from scope): Event shows Overview + YAML only and has no Delete (model rule 3/5); the "Events: No events found" section inside an Event inspector is gone with the tab model.

## Scope

1. Pure model `ui/src/lib/inspect/kindBlocks.ts`: `kindBlocksOf(kind, apiVersion, doc, ctx)` → typed `KindBlock[]` (tables, kv rows, banner, links). RBAC (Role, ClusterRole, RoleBinding, ClusterRoleBinding), Ingress, Certificate in slice 48-1; PVC, PV, StorageClass, ServiceAccount links in 48-2; Node, Namespace, Event in 48-3.
2. One renderer `object/KindBlocks.tsx`, mounted by `ObjectBody` in the Overview part, before Metadata.
3. Certificate Overview fix: `ResourceTable` passes the full column list as an additive 4th argument; App stores it in the snapshot.
4. Health badge for Certificate (Ready / Not ready / Expiring) and Node (Ready / Cordoned / NotReady) through the existing model `badge`.
5. Model actions (additive ids reserved in CS-46 §2): `cordon`, `uncordon`, `drain` (Node), `use-namespace` (Namespace). Four new icons in `Icon.tsx`.
6. Links: every resource reference is a link through the existing `onShowResource`, plain text when the kind does not resolve.

## Out of scope

- Workload kinds (CS-47), Topology, Pod inspector.
- Rust/IPC. Anything the UI cannot derive from the loaded document or from the existing read-only `listResourceTable` is an open question in design.md §9.
- Certificate "Renew now", Ingress "Open in browser" (need a mutation / opener capability: Q3, Q4).

## Dependencies

CS-46 frozen interfaces (design §2, §3, §6): used and only extended additively. No new npm dependency, no new colour, no new IPC.
