# cs-33-helm-topology — UI/UX

Follows `docs/vi/design/ui-shell.md` (activities as tabs), `docs/vi/design/ipc-contract.md` and `design.md` §1.4/§5. Self-check against `docs/agent/ui-quality-checklist.md` `[doc]` items: deviations listed in §9.

## 1. Placement
- **Helm releases**: sidebar item "Helm" (under the cluster, after Workloads/Config); opens a tab in `main`. Palette `helm.releases.open`. A release row opens an inspector (right zone or tab) with tabs Values / Manifest / History.
- **Topology**: tab "Topology" in the object inspector of a Pod, Deployment/StatefulSet/DaemonSet/CronJob/Job/ReplicaSet, Service, Ingress; also a standalone tab via palette `topology.open` (asks for namespace + root). Namespace is always the object's / the namespace picker's.
- **Apply documents**: palette `yaml.applyDocuments` → a tab with a Monaco YAML editor (existing `CodeEditor`) on the left and a document list on the right.
- All three show the cluster banner of the window; none is reachable by agents (`agentAllowed: false`).

## 2. Mockup
See `mockup.html` (illustrative, not the shipped UI). Main wireframes:

```
Helm releases — prod-eu [ns: shop ▾] [ ] all namespaces        (Refresh)
┌──────────┬───────┬────────────┬─────────┬──────────┬─────┬──────────────┐
│ NAME     │ NS    │ CHART      │ APP VER │ STATUS   │ REV │ UPDATED      │
│ web      │ shop  │ web-1.4.2  │ 2.3.1   │ deployed │ 7   │ 2026-11-20…  │
│ redis    │ shop  │ redis-19.1 │ 7.2.4   │ failed ▲ │ 3   │ …            │
└──────────┴───────┴────────────┴─────────┴──────────┴─────┴──────────────┘
Inspector: web (shop) rev 7   [Values] [Manifest] [History]      (Uninstall…)
 Values  ◉ Structure ○ Redacted ⚠   replicaCount: 3  image: { repository: <masked> … }
 Manifest  ▸ 1 Deployment/web  ▸ 2 Service/web  ▸ 3 Secret/db (values masked) …
 History   rev 7 deployed web-1.4.2 · rev 6 superseded … [Rollback to 6…]

Topology — Deployment/web (shop)                          3 hidden pods
 Ingress ──► Service ──► Deployment ──► ReplicaSet ──► Pod
 [web-ing]   [web]       [web ●ok]      [web-7d9 ●ok]  [aaa ●ok] [bbb ▲warn]
 legend: ● ok  ▲ warn  ■ bad  ? unknown (shape + label, not colour alone)

Apply documents                                     [Dry-run] [Apply all (3)]
 Editor (YAML, --- separated)   │ 1 Namespace/shop        ✓ ready · created
                                │ 2 Deployment/web (ns shop) ◷ deferred
                                │ 3 Secret/db             ✕ refused (view-only)
```

## 3. Components
| Component (file) | Data source | Responsibility |
|---|---|---|
| `helm/ReleasesTable.tsx` | `helm_releases_list` | virtualized table, sort, ns/all toggle, unavailable states |
| `helm/ReleaseInspector.tsx` | `helm_release_*` | header + tabs, Uninstall action |
| `helm/ValuesView.tsx` | `helm_release_values` | masked tree, detail radio (Structure default / Redacted + warning) |
| `helm/ManifestDocs.tsx` | `helm_release_manifest` | collapsible document list (text only), "Open in editor" copies to Apply documents |
| `helm/HistoryTable.tsx`, `RollbackDialog.tsx` | `helm_release_history`, `helm_mutation_prepare/execute` | rows + Rollback → existing `MutationDialog` pattern (context, revision, chart, Confirm; Uninstall adds typed name) |
| `topology/TopologyGraph.tsx`, `TopologyLegend.tsx` | `topology_get` + `lib/topology/layout.ts` | SVG layers, edges, health markers, keyboard graph navigation |
| `yaml/ApplyDocuments.tsx`, `DocumentList.tsx`, `DocumentResult.tsx` | `manifest_docs_dry_run/apply` | editor + per-document status, diff of a selected document (existing `ManifestDiff`), results |

## 4. States
- **loading**: skeleton rows (table) / spinner (graph) after 200 ms; helm calls show Cancel.
- **empty**: Helm "No Helm releases in <ns> — Helm lists releases stored as Secrets; try 'all namespaces'." Topology "Nothing else is connected to <Kind/name> in <ns>." Apply documents: "Paste one or more YAML documents separated by `---`."
- **populated**: table ≤ 500 rows (+"more exist — narrow the namespace"); numbers/age via existing formatters; graph ≤ 200 nodes (+"N pods hidden"); document list ≤ 50.
- **unavailable** (per reason token, exact copy in feature.md §6): `notInstalled`, `unsupportedVersion`, `clusterUnreachable`, `forbidden`, `releaseNotFound`, `timeout`, `tooLarge`, `invalidOutput`, `cancelled`, `failed`; each with static hint + Retry; Helm storage hint "only the default Secret driver is listed".
- **not connected / context switched / permission denied**: existing shell states; a window never switches context (#34); a helm result arriving for a closed window is dropped.
- **long data**: 1000+ releases impossible (cap 500); history ≤ 256; manifest documents lazily expanded (collapsed by default, one open at a time past 20 docs).
- **per-document status chips** (icon + text): ready·changed, ready·unchanged, ready·created, deferred, invalid(reason), conflict(n fields), refused(secret), applied, failed(reason). Apply disabled with the reason when any document is invalid / refused / conflict.
- **after edit**: editing the text after dry-run clears the ticket and results ("Text changed — dry-run again").

## 5. Interaction
- Keyboard: every action is a command (`helm.releases.open`, `helm.release.rollback`, `helm.release.uninstall`, `topology.open`, `yaml.applyDocuments`) with palette entry + cheatsheet row; no default keybinding in v1 (avoid clashes; user can bind). Table: arrow keys, Enter opens inspector. Graph: the SVG is one tab stop; arrows move between nodes (left/right layers, up/down within a layer), Enter opens the object, `Esc` returns focus to the tab. Dialogs follow the existing mutation dialog focus trap; uninstall focuses the typed-name field; Confirm disabled until the name matches exactly.
- Selection: single row; context menu on a release: Values, Manifest, History, Rollback…, Uninstall…
- Topology node click/Enter = open inspector of that object in this window (same cluster).

## 6. Accessibility
Roles: table (`grid`), tabs (`tablist`), dialog (`alertdialog` for uninstall), graph `role="img"` group with `<title>`/`aria-label` per node ("Pod web-7d9-aaa, health ok, owned by ReplicaSet web-7d9") and a visually-hidden list alternative of nodes/edges for screen readers. Status never colour-only (icon + text + shape). Focus visible; contrast ≥ AA in light and dark (tokens only, C1). Masked values announced as "masked".

## 7. Untrusted content rendering
Release names/charts/descriptions, resource names, document text and labels come from the cluster/helm: rendered as text only (no `dangerouslySetInnerHTML`, ESLint-enforced), truncated with title, control characters neutralized by the backend. Values/manifest masks are applied in Rust; the UI never unmasks. The Monaco editor content is the user's own text.

## 8. Test & evidence mapping
UI acceptance tests (planner follow-up at 33-3 start, vitest/RTL): `ReleasesTable` (ok / each unavailable reason / ns toggle / cap note), `ValuesView` (masked default, redacted warning, no raw control), `ManifestDocs` (Secret masked placeholder shown, text-only), `RollbackDialog` (context shown, single use, uninstall typed name gate), `layout.ts` (columns by layer, stable order, edges only between existing nodes), `TopologyGraph` (titles, keyboard nav, truncated note, no HTML injection), `ApplyDocuments` (per-document chips, Apply gating, edit clears ticket, partial-failure result), command registry (ids unique, `agentAllowed: false`, no deep link), no Storage use. Evidence EVD-cs-33-1..N: screenshot per state, light + dark (capture deferred to first demo, #32). **Not run** note applies when a headless planner writes them.

## 9. Out of scope / open questions
Out: file open/drag-drop (Q9), pan/zoom/drag graph (Q3), Helm install/upgrade, raw values. Default keybindings intentionally omitted (§5). **Not verified in this planner pass:** the `[doc]` items of `docs/agent/ui-quality-checklist.md` were not cross-checked line by line, and `ui-shell.md` was not read for how sidebar/activity entries are registered (the 33-3 allowed files assume `Sidebar.tsx` + the command registry) — Opus's G1 review must do both and list any deviation here. Open: Q3 (graph dependency), Q4 (values detail), Q15 (CRD + CR in one batch) in `tasks.md`.
