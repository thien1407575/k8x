# CS-35 — Current state: main-panel resource lists (audit 2026-11-23)

Static read of `ui/src` on `ai/cc/p1-integration` @ 6c35982 (Sonnet Explore audit, Opus-recorded). Paths relative to `ui/src`. Not verified: layout.json persistence of column state, palette search, 200% zoom.

## 1. Kinds and renderers
- Pods (`v1/pods`) only: `PodsUsageTable` -> `PodsTable` (App.tsx:4867, inside `pods-view` App.tsx:4716).
- Nodes: `NodesUsageTable` = `ResourceTable` + CPU/MEM extra columns (App.tsx:338-363, 5318).
- Every other sidebar kind (lib/nav/tree.ts:64-125: Cluster, Workloads, Config, Network, Storage, Access Control) and CRDs (tree.ts:138-139): generic `ResourceTable` (App.tsx:5331), mounted with `key={activity.id}` (first page reloads per tab focus).

## 2. Columns, sort, status, age
| Aspect | PodsTable | ResourceTable |
|---|---|---|
| Columns | Status, Name, [Namespace], Ready, Restarts, [CPU/MEM], Node, IP, Age; `-L` label cols, `--show-labels`, Logs button (PodsTable.tsx:103, 319-327, 811-830) | server Table columns priority 0 (+ Namespace first when -A); "Wide" shows priority>0 (ResourceTable.tsx:696-710, 827-833) |
| Header sort | Name, Namespace, Restarts, Node, IP, Age, CPU, MEM; `aria-sort` (:107-114, 719-751) | none except Nodes extra columns (:415-420, 729-737); else only `--sort-by` |
| Default sort | server order | server order (Nodes top view: CPU desc, App.tsx:5313-5325) |
| Column menu | `PodsColumnsMenu` (name not hideable, Reset), per activity, not on disk (shellStore.ts:9, 687) | none |
| Resize | drag, keyboard, double-click reset (:474-542, 782-805) | none |
| Status | dot + colour + text via `statusTone` (:71-87, 852-858); err rows tinted | plain mono text (`cellText` :769) |
| Age | `formatAge` 42s/14m/4h/3d (:90-96) | raw server string ("3d4h") |
| Truncation | truncate + `title` (:861-896) | none |
| Density | compact 30 / comfortable 38 toggle, not persisted | none |

## 3. Interactions
- Pods keys: arrows/PgUp/PgDn/Home/End, Enter inspector, `d` describe, `l` logs, `s` shell, `y` yaml, Shift+F port-forward (PodsTable.tsx:603-637, lib/table/rowKeys.ts:62-76). `/` and `r` via App.onViewKeyDown (App.tsx:3852-3867).
- Generic keys: same moves, Enter/y/d -> `onRowAction`; `l`/`s`/`F` show "not available yet" (ResourceTable.tsx:530-587); Esc on grid clears filter (:570).
- Click selects and opens the inspector (both). No double-click, no row context menu (only right-click handler is TabStrip.tsx:345), no hover row actions except Pods Logs button.
- Row actions for the SELECTED row render in the header line (ResourceTable.tsx:843): `ResourceActions` (Delete/Scale/Restart, RBAC-aware), `RolloutButton`, `NodeActions` (App.tsx:5168-5254).
- Single selection only (`selectedKey`); no multi-select or bulk actions.
- FilterBar: text, !text, /regex/, restarts>3, -l, --sort-by, kubectl paste; parse error with column; chips with server/local badge; Copy-as-kubectl and autocomplete pods-only (App.tsx:4764-4770, ResourceTable.tsx:43).
- NamespacePicker (titlebar, 1-6 namespaces) is disabled unless a Pods tab is live (App.tsx:4601-4602, 5841).

## 4. States
- Pods: `TableSkeleton`, `ErrorState` with retry, too-many-pods guard with "Load anyway", partial-namespace failure banner, empty copy, live status line (Syncing / Live · updated Ns ago / Reconnecting (n) / Failed), stale label + dimming (App.tsx:4684-4877).
- Generic: no watch; one-shot paged `listTable`, manual Refresh/`r`, "updated Ns ago" (:296-299, 823); 8 grey bars skeleton (:625-630); `describeResourceError` (lib/discovery/view.ts:607-666: gvrNotFound, 403, 410, selector, notConnected, auth); empty "No <resource> in ..." with no next step; no-match; next-page error; truncated / dropped-columns notices; Load more after 2000 rows.
- Both virtualised (@tanstack/react-virtual, overscan 10, row 30).

## 5. Problems (P1..P19)
- **P1** No status styling in ResourceTable (Deployment 0/3, Node NotReady, Job Failed look healthy); breaks D3 colour+icon+text (ResourceTable.tsx:769 vs PodsTable.tsx:852-858). Largest gap.
- **P2** Age format differs (formatAge vs raw server string).
- **P3** Generic table has no header sort / `aria-sort` (ResourceTable.tsx:713-742).
- **P4** No column menu, resize or persistence for generic kinds; menu hard-wired to `POD_COLUMN_IDS` (PodsColumnsMenu.tsx:33, 105-117).
- **P5** Generic lists have no live updates and no stale marker.
- **P6** Namespace picker is pods-only.
- **P7** Copy-as-kubectl and autocomplete pods-only; generic placeholder still says "kubectl get pods".
- **P8** `l`/`s`/`F` advertised but "not available yet" on generic rows (ResourceTable.tsx:577-586); no Logs path for Deployments/Jobs.
- **P9** Generic cells: no truncation, no `title` (checklist 1).
- **P10** Generic skeleton not shaped like the table; empty states give no next action (checklist 6; view.ts:669-674).
- **P11** Two header/toolbar layouts for one concept (Pods: scope · live · Density · Refresh; generic: title, count, scope, freshness, Wide, Refresh). Pods has no row count.
- **P12** Key handler scoping differs (`/`, `r`, Esc) between the tables (App.tsx:3852-3856; ResourceTable.tsx:530-570).
- **P13** Generic row ids are index-based (`resource-row-<i>`, :755) so `aria-activedescendant` shifts on sort/filter; `role="grid"` only on ResourceTable.
- **P14** No multi-select / bulk actions.
- **P15** No row context menu or hover actions; actions only discoverable after selection.
- **P16** Pods `statusTone` misses ImagePullBackOff, ErrImagePull, OOMKilled, Error, CreateContainerConfigError, Terminating, Completed (PodsTable.tsx:71-87).
- **P17** ResourceTable imports `ROW_HINT_MS` from PodsTable (code coupling, not user-visible).
- **P18** 403 offers Retry only, no hint; disconnected has no action (view.ts:622-629, 653-654).
- **P19** "Wide" exists only for generic tables; Pods has no wide mode.
