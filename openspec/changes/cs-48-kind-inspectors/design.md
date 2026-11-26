# CS-48 — Design

Design-gate: Opus self-approves at G1 (#52). Everything below is UI-only (Zone C).

## 1. Layering

```
doc (ObjectView JSON) ──► kindBlocksOf(kind, apiVersion, doc, ctx) ──► KindBlock[]   (pure, sanitized, capped)
                                   │
              ObjectBody (Overview part) ──► <KindBlocks blocks onShowResource/>
related lists (48-2/3) ──► lazy hooks ──► listResourceTable (existing, read-only) ──► KindBlock[]
```

The pure model says WHAT is shown. `KindBlocks.tsx` renders it. Links are data (`ResourceLink`); the host decides navigation (`onShowResource`), as for the CS-46 owner links.

## 2. New pure module `ui/src/lib/inspect/kindBlocks.ts`

Own file so CS-47 and CS-48 never edit the same model file.

```ts
export type BlockTone = "ok" | "warn" | "err" | "info" | "muted";
export type ResourceLink = { gvr: string; namespace: string | null; name: string };
export type BlockChip = { text: string; write?: boolean; tone?: BlockTone };
export type BlockCell = { text?: string; mono?: boolean; tone?: BlockTone; chips?: readonly BlockChip[]; link?: ResourceLink };
export type KindBlock = {
  id: string;            // stable testid suffix: "rules" | "roleref" | "subjects" | "ingress-overview" | "ingress-rules" | "tls" | "cert-overview" | "cert-validity" | ...
  title: string;
  hint?: string;         // muted, e.g. "2 rules"
  banner?: { tone: "warn" | "err"; title: string; text: string };
  kv?: readonly { label: string; cell: BlockCell }[];
  table?: { columns: readonly string[]; rows: readonly (readonly BlockCell[])[]; empty?: string };
  progress?: { percent: number; tone: BlockTone };
};
export type BlockCtx = { namespace: string | null; now: number /* epoch ms, injected */ };
export function kindBlocksOf(kind: string, apiVersion: string, doc: Record<string, unknown>, ctx: BlockCtx): KindBlock[];
export function certBadgeOf(doc: Record<string, unknown>, now: number): { tone: BlockTone; text: string } | null;
```

Rules:

1. Gated on kind **and** apiVersion (like `kindSections`): `rbac.authorization.k8s.io/v1` Role, ClusterRole, RoleBinding, ClusterRoleBinding; `networking.k8s.io/v1` Ingress; `cert-manager.io/v1` Certificate. A CRD merely named `Role` gets `[]`. 48-2/3 add `v1` PersistentVolumeClaim, PersistentVolume, ServiceAccount, Node, Namespace, Event and `storage.k8s.io/v1` StorageClass.
2. Safe readers only (`rec/arr/str`, same pattern as `objectSections.ts`), `sanitizeStripped`, caps: cell text 512, chip 128. Hostile or missing shapes never throw; they yield an empty table with `empty` copy.
3. Caps: 200 table rows per block (extra → `hint` `+N more`); ≤ 20 chips per cell (extra → one `+N` chip).
4. `now` is injected: `kindBlocksOf` never reads a clock.
5. `genericSections` is unchanged: the spec/status tree stays below Metadata. Blocks render **above** Metadata.

### 2.1 RBAC

- **Role / ClusterRole** → block `rules`, columns `API group | Resources | Verbs`, one row per `rules[]`. API group `""` → `core`. Resources cell = chips of `resources` (a `resourceNames` list is appended as `name`), or `nonResourceURLs` chips when there are no resources. Verbs cell = chips; `write: true` for `create update patch delete deletecollection escalate bind impersonate` and `*`. `hint` = `N rules`. Empty → `empty: "No rules."`.
- **RoleBinding / ClusterRoleBinding** → block `roleref` (kv: Kind, Name as link, API group) and block `subjects` (columns `Kind | Name | Namespace`, `hint` = `N subjects`).
  - roleRef link: `Role` → `rbac.authorization.k8s.io/v1/roles` in the binding namespace (`ctx.namespace`); `ClusterRole` → `rbac.authorization.k8s.io/v1/clusterroles`, namespace `null`.
  - subject link: `ServiceAccount` → `v1/serviceaccounts`, namespace `subject.namespace ?? ctx.namespace`; `User`/`Group` → text only.
- "Grants" and "Bound by" (mockup) need the referenced object, not the document: Q1.

### 2.2 Ingress

- `ingress-overview` kv: Class (`ingressClassName`), Address (`status.loadBalancer.ingress[]` ip/hostname).
- `ingress-rules`: columns `Host | Path | Backend`. Rows = `spec.rules[].http.paths[]`. Path cell = `path` (mono) + `pathType` chip. Backend = `service.name:port` (`port.number` or `port.name`) linking to `v1/services` in `ctx.namespace`; a `resource` backend is text without link. Missing host → `*`. `spec.defaultBackend` → a row `*`, `(default)`.
- `tls` (only when `spec.tls` is non-empty): per entry, hosts chips and the secret link (`v1/secrets`).
- Per-backend "N ready" chip: Q2.

### 2.3 Certificate (`cert-manager.io/v1`)

- `cert-overview` kv: Ready (chip: `True` → ok, `False` → **err**, anything else → warn: fixes the grey dot), Issuer (`spec.issuerRef`, kind-aware link: `ClusterIssuer` → `cert-manager.io/v1/clusterissuers`, `Issuer` → `…/issuers`), Secret (link), DNS names (chips).
- `cert-validity`: `progress` = elapsed share of `status.notBefore`→`status.notAfter`, clamped 0–100 (no bar without notBefore); kv Not before, Not after (`<date> · in N days` / `expired N days ago`), Renewal (`status.renewalTime`; `overdue Nd` when before `now`). Tone: ≤ 0 days → err, ≤ 14 days → warn, else ok.
- `banner` (err) when Ready ≠ True: title `Not ready: <reason>`, text = condition `message`.
- `certBadgeOf`: `Ready` ok / `Not ready` err / `Unknown` warn; `Expiring` warn when Ready and notAfter ≤ 14 days. Passed as `badge` to `inspectorModelOf`.

## 3. Overview snapshot fix (Certificate "Age: letsencrypt")

Minimal, no existing test edit:

- `ResourceTable.onRowAction` gets an **additive 4th argument** `allColumns: readonly TableColumn[]` = `table.columns` (server order, aligned 1:1 with `row.cells`). The 3rd argument keeps its CS-21 R4 meaning (existing test "columns follow the wide toggle" stays green).
- `App.tsx` stores `columns: allColumns ?? columns` in `objectSnapshotRef`.
- `ObjectInspector` already calls `overviewRows(snapshot.columns, snapshot.row)`: with aligned inputs the Overview lists Ready, Secret, Issuer, Status, Age in column order.

## 4. Edits to shared files (minimal; for CS-47 reconciliation)

| File | Edit | Additive |
|---|---|---|
| `lib/inspect/inspectorModel.ts` | optional input `unschedulable?: boolean \| null`; Node actions `cordon`/`uncordon` + `drain`; Namespace action `use-namespace`. No tab or id removed | yes (ids reserved in CS-46 §2) |
| `components/icons/Icon.tsx` | `ICON_NAMES` += `cordon`, `uncordon`, `drain`, `switch` (4 drawings, `currentColor`) | yes |
| `components/inspector/object/ObjectBody.tsx` | optional prop `kindBlocks?: readonly KindBlock[]`, rendered in the Overview part before Metadata | yes |
| `components/inspector/ObjectInspector.tsx` | compute blocks from the loaded doc; pass `badge`, `unschedulable`; new optional prop `modelActions?: Partial<Record<"cordon"\|"uncordon"\|"drain"\|"use-namespace", { onClick: () => void; disabledReason?: string }>>` (there is no inspector-action map today: `rowActions` renders only ids it has a handler for). An id with no entry renders nothing; `disabledReason` set => icon disabled, reason in tooltip + `aria-describedby`. `ResourceLink.namespace: null` maps to `""` for `onShowResource` (its `namespace` is `string`) | yes |
| `components/ResourceTable.tsx` | 4th arg of `onRowAction` | yes |
| `App.tsx` | snapshot capture (one line); build `modelActions` for the Node/Namespace inspector mount: `resource.cordon\|uncordon\|drain` via `registry.dispatch` (as `openNodeOps`) with the `opsAccess`/`windowSafe` gate, and `use-namespace` via `workbench.switchNamespace` | yes |

CS-47 owns the workload bodies and their health derivation and also touches `ObjectBody.tsx` / `ObjectInspector.tsx`. The hooks above are additive; the UI lane is serial, whoever merges second rebases.

## 5. Interactions and gating

- **Node:** Cordon/Uncordon/Drain are icon actions routed to the existing Confirm-only flows after a dry-run (#50; drain lists evicted and blocked pods with PDB). Safe cluster (#55) and RBAC denial disable them with a reason (same `opsAccess` check as `NodeActions`). Delete stays in ⋯, disabled with a reason on protected cluster objects (#51).
- **Namespace:** `use-namespace` dispatches the existing `workbench.switchNamespace` with the namespace name (CS-43). Real behaviour from a Namespace inspector: the focused tab is cluster-scoped, so `scopeControlState` is disabled and the command takes its documented fallback (opens/dedupes a Pods tab pinned to that namespace; it never retargets a background tab). That is accepted: the tooltip reads "Use as namespace scope" and the visible outcome is the pinned Pods tab. There is no "current scope" indicator (no source for it). It is a UI preference, not a cluster write: allowed on a safe cluster. Delete (⋯) keeps typed `delete` (#40) and #51 for protected namespaces; the blast-radius banner is the dialog's job (CS-49); the count source is Q5.
- **Event:** no Events tab, no Delete (CS-46 model). 48-3 adds the `Object` row as a link (`involvedObject` → `onShowResource`).
- #34: none of these actions carries a context or cluster argument.

## 6. Related lists (48-2, 48-3)

Lazy hooks on the existing `listResourceTable` (read-only, limit 200, one call per list per identity, fetched when the block mounts; the Overview part stays mounted across tab switches, so no refetch):

- Node "Pods on this node": `fieldSelector=spec.nodeName=<node>` on pods; the table cells (Name, Status) are enough. Works today.
- PVC→pods ("used by") and ServiceAccount→bindings ("bound by") need `spec`/`subjects`, which table cells do not carry: Q1.

Where the table API is not enough the block is omitted; nothing is mocked and no Rust is written.

## 7. Accessibility, density, tokens

`<table>` with `<th scope="col">`, `text-xs`, rows ≥ 24 px, links are `<button>` styled as links with the focus ring. Chips use the existing `CHIP_CLASS`; `write` chips use the `warn` token. No new colours. Long tokens use `[overflow-wrap:anywhere]` (CS-46 §8; `inspector.noBreakAll.test.ts` covers the new files).

## 8. Risks

- `ObjectBody.tsx` / `ObjectInspector.tsx` are hot and shared with CS-47: keep to §4.
- Related lists add IPC calls: one per block mount, capped at 200 rows.
- A caller that ignores the 4th snapshot arg keeps today's behaviour.
- `Icon` guard tests pin the icon list: Integrity-ack in tasks.md.

## 9. Open questions (maintainer; each with a recommendation)

1. **Used-by / bound-by** (PVC→pods, SA→bindings, Role "Bound by", binding "Grants"). Table cells do not carry `spec`/`subjects`. *Recommend:* 48-2 ships the links that come from the document itself (PVC→PV, PV→claim, PV→SC, default-class mark); used-by / bound-by wait for a small backend read (`resource_related`) in a Rust CS. Until then the Related tab shows owners only.
2. **Ingress backend readiness** (mockup "2 ready"). `resourceServiceEndpoints` exists. *Recommend:* lazy, one call per distinct backend, ≤ 10 backends, otherwise "—". Not in the three slices below; follow-up.
3. **Certificate "Renew now"** is a write (cert-manager `Issuing` condition / annotation) through the mutation pipeline. *Recommend:* separate CS with Zone B review.
4. **Ingress "Open in browser"** needs the Tauri opener capability (Zone A). *Recommend:* omit; the host is copyable text.
5. **Namespace resource counts and quota** (mockup "Resources 11 total", delete blast radius). *Recommend:* lazy on opening the section: six core kinds via `listResourceTable` `limit=1` + `remainingItemCount`, plus `v1/resourcequotas`; accept ~7 calls per open. Not in the three slices; follow-up once approved.
6. **Default StorageClass mark** reads annotation `storageclass.kubernetes.io/is-default-class` from the document: no backend work, included in 48-2.
