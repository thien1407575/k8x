# CS-48 — Tasks: kind inspectors (RBAC, Network, Storage, Certificate, cluster-scoped)

Spec: `proposal.md`, `design.md` (§2 pure model, §3 snapshot fix, §4 shared-file edits), `specs/kind-inspectors/spec.md`, `ui-ux.md`, `feature.md`, `mockup.html` (Storage + ServiceAccount views; everything else is in `phase4-v1.html`). Branch per slice from `ai/cc/cs-48-kind-inspectors`. Acceptance tests are planner-owned and **READ-ONLY**; escalate after 2 CI failures. No new dependencies, no new IPC, no Rust, no `unsafe`, no `unwrap`/`expect`/`panic!`. Zone C throughout; reviewer: Claude (no Zone A/B file).

Never touch: Zone A (`zones.toml`), `docs/vi/TASKS.md`, `ui/src/lib/bindings.ts`, `ui/src/lib/api.ts`, `ui/package.json`, `pnpm-lock.yaml`, `crates/**`, workload-kind inspectors (CS-47).

## Slice table

| Slice | Zone | Lane | Implementer | Depends on | Review |
|---|---|---|---|---|---|
| 48-1 RBAC + Ingress + Certificate + snapshot fix | C | ui | Sonnet | red `kindBlocks.test.ts`, `ResourceTable.cs48.test.tsx` | Claude |
| 48-2 Storage + ServiceAccount links | C | ui | Sonnet | 48-1, red `kindBlocks.storage.test.ts` (Storage/SA parts) | Claude |
| 48-3 Node / Namespace / Event | C | ui | Sonnet | 48-2, red `inspectorModel.cs48.test.ts`, `kindBlocks.storage.test.ts` (Node/Event parts) | Claude |

UI lane is serial. `ObjectBody.tsx` / `ObjectInspector.tsx` / `App.tsx` are shared with CS-47: rebase onto `p1-integration` before each slice and keep to the additive hooks in design §4.

## 48-1 — RBAC, Ingress, Certificate, snapshot alignment

Allowed files:
- `ui/src/lib/inspect/kindBlocks.ts` (replace the stub bodies of `kindBlocksOf` for Role/ClusterRole/RoleBinding/ClusterRoleBinding/Ingress/Certificate and `certBadgeOf`; keep every exported name and type; other kinds return `[]`)
- `ui/src/components/inspector/object/KindBlocks.tsx` (NEW renderer)
- `ui/src/components/inspector/object/KindBlocks.test.tsx` (NEW, implementer-owned)
- `ui/src/components/inspector/object/ObjectBody.tsx` (only: optional prop `kindBlocks`, rendered in Overview before Metadata)
- `ui/src/components/inspector/ObjectInspector.tsx` (only: compute blocks from the loaded doc; pass `badge`; prefer the snapshot's full columns)
- `ui/src/components/ResourceTable.tsx` (only: 4th arg of `onRowAction`)
- `ui/src/App.tsx` (only: the `objectSnapshotRef.current.set(...)` capture in `onRowAction`, store `allColumns ?? columns`)

Tasks:
- [ ] 1.1 `kindBlocksOf` for RBAC / Ingress / Certificate per design §2.1–2.3; sanitized, capped, never throws.
- [ ] 1.2 `KindBlocks.tsx`: table (`th scope=col`), kv, chips (write chips use the `warn` token), banner, progress bar, links as buttons (focus ring, ≥ 24 px). Testids `kind-block-<id>`.
- [ ] 1.3 `ObjectBody` mounts blocks in the Overview part; `ObjectInspector` passes `onShowResource`, `now`, and the `certBadgeOf` badge to the model.
- [ ] 1.4 Snapshot: `ResourceTable` 4th arg `allColumns`; App stores it; `ObjectInspector` pairs with it.
- [ ] 1.5 Implementer-owned tests: renderer (table rows; link click calls `onShowResource` with `{gvr, namespace, select}`; unresolved kind renders text); Certificate Overview shows Issuer and Status and not "Age: letsencrypt" for the fixture row.

Checks: `just ui-check`, `just guard`. DoD: `kindBlocks.test.ts` and `ResourceTable.cs48.test.tsx` green; existing `ResourceTable.rowaction.test.tsx`, `ObjectInspector.*`, `objectSections.test.ts` green and untouched.

## 48-2 — Storage and ServiceAccount (document-derived)

Allowed files:
- `ui/src/lib/inspect/kindBlocks.ts` (PVC, PV, StorageClass, ServiceAccount cases)
- `ui/src/components/inspector/object/KindBlocks.tsx`
- `ui/src/components/inspector/object/KindBlocks.test.tsx` (extend; implementer-owned)

Tasks:
- [ ] 2.1 `pvc-binding`, `pv-binding`, `sc-overview` (labels `Reclaim policy`, `Binding mode`; `default` chip from the annotation), `sa-secrets` per the red test and `mockup.html`.
- [ ] 2.2 Used-by / bound-by are NOT built (design §9 Q1). No placeholder UI that implies they exist.

Checks: `just ui-check`. DoD: the PVC / PV / StorageClass / ServiceAccount describes of `kindBlocks.storage.test.ts` green.

## 48-3 — Node, Namespace, Event

Allowed files:
- `ui/src/lib/inspect/kindBlocks.ts` (`nodeBadgeOf`, Event case `event-object`)
- `ui/src/lib/inspect/inspectorModel.ts` (additive: optional `unschedulable`; Node `cordon|uncordon` + `drain`; Namespace `use-namespace`)
- `ui/src/components/icons/Icon.tsx` (additive: `cordon`, `uncordon`, `drain`, `switch`)
- `ui/src/components/inspector/object/NodePods.tsx` (NEW: lazy `listResourceTable` on pods with `fieldSelector=spec.nodeName=<node>`, limit 200)
- `ui/src/components/inspector/object/NodePods.test.tsx` (NEW, implementer-owned)
- `ui/src/components/inspector/object/KindBlocks.tsx`
- `ui/src/components/inspector/ObjectInspector.tsx` (only: Node badge, optional `modelActions` prop rendered in `rowActions`, `NodePods`)
- `ui/src/App.tsx` (only: route `cordon`/`uncordon`/`drain` to `resource.cordon|uncordon|drain` and `use-namespace` to `workbench.switchNamespace`, by building the new `modelActions` prop of `ObjectInspector` for the Node/Namespace mount; design §4)
- `ui/src/components/inspector/ObjectInspector.cs48.test.tsx` (NEW, implementer-owned)

Tasks:
- [ ] 3.1 Model ids per `inspectorModel.cs48.test.ts`.
- [ ] 3.2 Four icons, `currentColor`, same viewBox and stroke rules as the CS-38 set.
- [ ] 3.3 Node: badge, banner "Scheduling disabled" when cordoned, icon actions through the existing dialogs (#50). Safe cluster and access denial disable them with the reason; Delete stays in ⋯ with #51.
- [ ] 3.4 Namespace: `use-namespace` icon dispatches `workbench.switchNamespace` (from a cluster-scoped inspector this opens the pinned Pods tab, design §5); no "current scope" indicator; never calls a mutation (#55: allowed on safe clusters).
- [ ] 3.5 Event: `event-object` block with the Object link.
- [ ] 3.6 Implementer-owned tests: (a) cordon icon dispatches `resource.cordon` and opens the existing dialog; (b) safe cluster disables cordon/drain with the reason; (c) `use-namespace` dispatches `workbench.switchNamespace` with the name, no IPC mutation; (d) `NodePods` makes one `listResourceTable` call per identity, with forbidden and empty states.

Checks: `just ui-check`, `just guard`. DoD: `inspectorModel.cs48.test.ts` and `kindBlocks.storage.test.ts` fully green; `git diff --stat` only Allowed files.

## Acceptance tests (planner-owned, committed `[red]`, READ-ONLY)

| File | Slice | Fails today because |
|---|---|---|
| `ui/src/lib/inspect/kindBlocks.test.ts` (+ stub `kindBlocks.ts`) | 48-1 | the stub throws "not implemented" |
| `ui/src/components/ResourceTable.cs48.test.tsx` | 48-1 | `onRowAction` passes no 4th argument (`allColumns` is `undefined`) |
| `ui/src/lib/inspect/kindBlocks.storage.test.ts` | 48-2 / 48-3 | same stub (`nodeBadgeOf`, PVC/PV/SC/SA/Event cases) |
| `ui/src/lib/inspect/inspectorModel.cs48.test.ts` | 48-3 | no `cordon`/`uncordon`/`drain`/`use-namespace` ids; the Event guard test passes today |

Not covered by red tests (implementer-owned): renderer markup, link wiring, Node pods list, action routing, safe-cluster gating of the new icons.

> Verification note: the red state is reasoned from the code but NOT executed by the planner (test runs need approval this session cannot grant). The implementer's first step is to run the four files and confirm each fails for the stated reason; if a test is wrong rather than red-for-the-right-reason, escalate to the planner, do not edit it. `inspectorModel.cs48.test.ts` casts its input (`as unknown as InspectorModelInput`) because `unschedulable` does not exist yet; 48-3 may keep the cast.

## Integrity-ack (pre-listed, Opus decides at G2)

No edits to existing tests are intended. Candidates, only if CI proves them necessary:
- `ui/src/components/icons/Icon.cs38.test.tsx`, `Icon.cs45.test.tsx`, `Icon.cs51.test.tsx` — if one pins the exact icon-name list or count, add the four new names (48-3, commit marked `[integrity-ack]`).
- `ui/src/components/ResourceTable.rowaction.test.tsx` — must stay unchanged (the 3rd argument keeps its meaning).
