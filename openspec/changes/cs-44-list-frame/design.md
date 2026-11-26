# CS-44 — Design (frozen interfaces)

Zone C. Text only (every string renders as text, never HTML). Tokens from `ui/src/index.css` `@theme`; no new colours, no new dependency, no new IPC, no storage.

## 1. `ListFrame` (modify `ui/src/components/list/ListFrame.tsx`)

All new props optional; existing props and behaviour unchanged (`ListFrame.test.tsx` stays green).

```ts
export type ListFrameProps = {
  // existing: title, count, namespaces, onNamespaces, filter, toolbar, state, onResetFilters, children
  /** Prefix for every frame test id. Default `list` (today's ids). ResourceTable passes `resource`. */
  testIdPrefix?: string;
  /** Header meta spans after the count (scope, freshness). Rendered as-is, in order. */
  meta?: ReactNode;
  /** Icon-button group in the header, after `filter`: Refresh, Columns, Density, then extras. */
  controls?: ReactNode;
  /** Buttons for `state.kind === "error"` (Retry, Refresh discovery, Reload). Absent = none. 403 never gets any. */
  errorActions?: ReactNode;
  /** Notice lines between the bulk slot and the body (stale, filter error/note, select-missing, extra banner). */
  notices?: ReactNode;
  /** True when the table has a checkbox column. Mounts the reserved bulk slot. */
  selectable?: boolean;
  /** Drops the root padding/gap classes when the caller's wrapper already provides them (ResourceTable). Default false. */
  bare?: boolean;
  /** The live `<BulkBar>`; absent while nothing is selected. */
  bulk?: ReactNode;
};
```

Test ids with prefix `p` (default `list`). The root keeps `list-frame` (not prefixed). Prefixed ids: `p-title` (new), `p-count`, `p-loading`, `p-empty`, `p-forbidden`, `p-error`, and for `filteredEmpty`: `list-filtered-empty` when `p === "list"`, else `p-no-match`. `p-retry`, `p-refresh-discovery`, `p-reload` are **not** produced by ListFrame: the caller puts its own buttons in `errorActions`. `list-namespaces` is unchanged (not prefixed; ResourceTable already uses that id).

Header DOM order, left to right: `<h2 p-title>`, `<span p-count aria-live="polite">`, `meta`, `ml-auto` group containing `filter` then `controls`. The title stays an `<h2>`.

**Bulk slot** (when `selectable`): `<div data-testid="bulk-slot" className="flex min-h-8 flex-col justify-center">` always mounted. It contains `bulk` when present, else the hint `Select rows for bulk actions` (`text-xs text-faint`). The idle hint row and the `BulkBar` toolbar row are both `h-8`, so idle → selected does not move the table. The slot is never given the `bulk-bar` test id.

Header, namespaces chips and bulk slot stay mounted in `loading`, `empty`, `error` states (no jump on state change).

**`BulkSlot` export.** The slot markup lives in a named export `BulkSlot({ children }: { children?: ReactNode })` from `ListFrame.tsx` (renders `data-testid="bulk-slot"`, the `min-h-8` classes and the idle hint when `children` is empty). `ListFrame` uses it for `selectable`/`bulk`. **Pods:** `BulkBar` and `useBulkSelection` live inside `PodsTable` (not in App), so `PodsTable` renders `<BulkSlot>{bar}</BulkSlot>` itself whenever `bulk !== undefined` (§7); the `ListFrame` in `renderPodsView` is therefore NOT `selectable`.

## 2. `BulkBar` (modify `ui/src/components/list/BulkBar.tsx`)

- The toolbar root keeps `data-testid="bulk-bar"` and `role="toolbar"`; it becomes `flex h-8 items-center gap-2 overflow-hidden` (no `flex-wrap`).
- The denied-lines block (`bulk-denied`) and the result block (`bulk-result`) move **out of the toolbar row**: `BulkBar` returns a fragment `<><div bulk-bar h-8>…</div>{denied}{result}</>`, the two blocks keep their test ids. They sit under the bar inside the slot (the slot is `min-h-8`, so it may grow below the bar). They appear only after an RBAC answer or a run, both user-initiated, so selecting rows never moves the table.
- Button test ids and texts unchanged (`BulkBar.test.tsx` green). `bulk-progress` stays in the row (single line, `truncate`).

## 3. `FilterBar` (modify `ui/src/components/FilterBar.tsx`)

New optional props `placeholder?: string` and `hint?: string`; defaults equal today's strings, so every existing FilterBar test is unchanged. The input gets `title={hint}` and `aria-describedby` → a visually-hidden element (`sr-only`, own id) with the same text. The input already sets `aria-describedby="filter-error"` while invalid (`FilterBar.tsx:235`): when invalid, the value is `"filter-error <hintId>"`, otherwise `<hintId>`. `ariaLabel` unchanged. The input is `role="combobox"` when autocomplete is on, so tests query it by `data-testid="filter-input"`.

Exported from `ui/src/lib/nav/kindTitle.ts`:

```ts
export const FILTER_SYNTAX_HINT: string;                    // today's long placeholder text, verbatim
export function filterPlaceholder(title: string): string;   // `Filter ${title.toLowerCase()}`
```

## 4. `kindTitle` (NEW `ui/src/lib/nav/kindTitle.ts`), pure

```ts
/** Friendly plural title for a list header and tab. Never throws. */
export function kindTitle(kind: string | null | undefined, resource: string): string;
```

Order:
1. Static sidebar label by resource: additive export `staticKindLabel(resource: string): string | null` in `tree.ts`, backed by the existing `GROUP_SLOTS` table (never a second copy; checked: it has `rolebindings`, `clusterrolebindings`, `serviceaccounts`, `persistentvolumeclaims`, `storageclasses`, …).
2. `kind` non-empty: **PascalCase plural of the kind** (no word splitting, same style as the built-in labels). Ends `ss|sh|ch|x|z` → `+es`; consonant + `y` → `ies`; ends `s` → unchanged (already plural, `Endpoints`); else `+s`.
3. Resource, first letter upper-case (`certificates` → `Certificates`). Empty resource → `""`.

Examples: (`"Deployment"`, `deployments`) → `Deployments`; (`"ClusterRoleBinding"`, `clusterrolebindings`) → `ClusterRoleBindings` (static label, rule 1); (`"ClusterIssuer"`, `clusterissuers`) → `ClusterIssuers`; (`"BackendPolicy"`, …) → `BackendPolicies`; (`"Mesh"`, …) → `Meshes`; (`"Endpoints"`, …) → `Endpoints`; (`null`, `widgets`) → `Widgets`.

Known limits: the static table is keyed by resource only, so two API groups with the same plural share a label (the sidebar has the same limit). The sidebar shows CRD items by raw `entry.label` = singular `Kind` (`ClusterIssuer`, or `Kind (group)` on collision; `discovery/kinds.ts:99,112`); the sidebar is out of scope, so title and tab show the plural while the sidebar item stays singular for CRDs (Open question 5).

## 5. `emptyGlyph` (NEW `ui/src/lib/table/emptyGlyph.ts`), pure

```ts
export const EMPTY_GLYPH = "—";                                        // U+2014
export function displayCell(value: string | null | undefined): string; // null, undefined, "" → EMPTY_GLYPH; else value
```

- `age.ts` `DASH` is replaced by an `EMPTY_GLYPH` import (same value; `age.test.ts` green).
- ResourceTable cell render and PodsTable ports/usage fallbacks use it.
- `cellText`/`NONE_TEXT` and `labelsText` stay untouched (sort/filter use and pinned tests).

## 6. `podWarnings` (NEW `ui/src/lib/table/podWarnings.ts`), pure

```ts
export type WarningEvent = { reason: string; message: string; count: number };
/** Key = `${namespace}/${podName}`. Counts rows with Type "Warning" and Object `pod/<name>`. */
export function podWarnings(
  columns: readonly { name: string }[],
  rows: readonly { namespace?: string | null; name: string; cells: readonly (string | null)[] }[],
): ReadonlyMap<string, WarningEvent>;
```

- Columns are found by name: `Type`, `Reason`, `Object`, `Message`. A missing column gives an empty map; it never throws.
- Several events for one pod: `count` = number of Warning events; `reason` and `message` = the **first matching row in input order** (the caller passes newest first).
- A row with null or absent `namespace`, a non-`pod/` Object (`node/…`, `deployment/…`), or a null cell is skipped.

**Feasibility (assumption the implementer verifies FIRST):** `TableRow` carries `namespace`, `name`, `cells` and there is no structured `involvedObject` on the row, so the join parses the `Object` cell. The API server's Table for events prints `Last Seen, Type, Reason, Object, Message` with `Object` as `pod/<name>` (kubectl convention). The repo's mock/demo data has no events table, so this was NOT observed in a fixture. 44-2 task 2.0: confirm the column names against a real `v1/events` table (Kiri k3s: `just kubeconfig=C:/Users/tutat/AppData/Local/Kiri/kubeconfig it <filter>` or a recorded page). If names differ, escalate to the planner before coding (the red test pins these names).

**Cost:** one `listResourceTable({group:"",version:"v1",resource:"events",fieldSelector:"type=Warning", …})` (≤ 500 rows; namespaced or `allNamespaces`) per Pods list load and per existing poll tick. Skipped when the Warning column is hidden.

## 7. `PodsTable` (modify)

- New optional prop `warnings?: ReadonlyMap<string, WarningEvent>`. Absent → no Warning column (the CS-05/06/40 column set stays frozen; guard test).
- Header `Warning` sits **right after `Restarts`**, before `Ports`/`Node` (`HEADER_COLUMN_ID` gets `warning`; hideable via column state like the others).
- Cell `data-testid="pod-warning-<name>"`: reason as text in `text-warn`, `title` = message. No event → `EMPTY_GLYPH`. Count > 1 → `reason ×N` (U+00D7).
- **Bulk slot (Pods).** `PodsTable` replaces its conditional `<BulkBar>` mount (`PodsTable.tsx:744`) with `<BulkSlot>{bulk bar when rows are checked}</BulkSlot>` whenever `bulk !== undefined`; `bulk-note` renders under the slot. Without `bulk`: no slot.
- **One Actions header.** When the Logs button is visible and/or `rowMenu` exists, exactly one trailing `<th scope="col" class="w-10 px-2 py-1.5"><span class="sr-only">Actions</span></th>`. The row's Logs `IconButton` and the `⋯` menu share one `<td>` (`flex justify-end gap-1`). The Logs button keeps its test id and label. `isVisible("logs")` hides only the Logs button; the column exists while either control does.
- Ports/usage fallbacks use `EMPTY_GLYPH`.

## 8. Pods header in `App.tsx` (`renderPodsView`, ~5010-5135 after the G1 sync with CS-55; edit only inside it)

The toolbar row and filter row are replaced by `ListFrame` header content:
- `title = kindTitle(null, "pods")`, `count` (existing row count text), `meta` = scope + live status + stale label (existing nodes moved, test ids unchanged: `pods-scope`, `live-status`, `stale-label`).
- `filter` = existing `FilterBar` with `placeholder={filterPlaceholder("Pods")}`. Copy kubectl stays inside `FilterBar` (`kubectlTarget`), rendered in the filter group.
- **CS-55 (merged, G1 binding):** `PodsStatusChips` (rendered under the `FilterBar` while `liveActivity !== null`) stays in the `filter` group, under the input, unchanged (ids, props, `handleToggleStatusChip`). The `statusSort` prop at the `PodsTable` mount stays as is. `PodsColumnsMenu` moves from beside the filter into `controls`.
- `controls` = Refresh (`refresh-pods`), Columns (`PodsColumnsMenu`), Density (`density-toggle`), in that order.
- The body chain (`podsViewError`, skeleton, warning, table) stays in App; `ListFrame` is used with `state={{kind:"ready"}}` and the existing content area as `children`.

**App.tsx is a hot file:** edit only inside `renderPodsView` and the one hook call for warnings; rebase onto `p1-integration` first (CS-41 precedent).

Warnings wiring: new `ui/src/lib/usePodWarnings.ts` hook `usePodWarnings({ enabled, clusterId, namespace, allNamespaces, refreshKey }) → ReadonlyMap<string, WarningEvent>`. Errors give an empty map (silent: the column shows `—`; events are decoration and never fail the Pods view).
- The Pods view is a watch (App has no pods poll), so the hook fetches on mount, on scope change, when `refreshKey` changes (App passes its refresh counter / the Refresh click), and then every `POD_WARNINGS_REFRESH_MS = 60_000` while `enabled`. The constant lives in the hook file; no new setting.
- **Subset (multi-namespace) mode:** one call with `allNamespaces: true`; the join key `ns/name` naturally ignores pods outside the subset. Never one call per namespace.
- `enabled` = live pods view, a cluster is pinned, and the Warning column is visible.
- **Default visibility:** the Warning column is **visible by default** whenever `warnings` is passed (R-G2-35-2 asks for the column). App tests that compare the full Pods header list gain `Warning`: pre-declared Integrity-ack, see tasks.md (Open question 4).

## 9. ResourceTable adoption (modify)

`ResourceTable` renders `ListFrame` with `testIdPrefix="resource"`:

| ListFrame prop | Content |
|---|---|
| `title` | `kindTitle(kindName, target.resource)`; `kindName` from the discovery entry already in scope, else `null` |
| `count` | existing `countText` |
| `meta` | `resource-scope`, `resource-freshness` spans (unchanged ids) |
| `filter` | `FilterBar` with `placeholder={filterPlaceholder(title)}` |
| `controls` | Refresh (`resource-refresh`), Columns (`ColumnsMenu`), then extras: Wide (`resource-wide`) |
| `errorActions` | `resource-retry`, `resource-refresh-discovery`, `resource-reload` (same ids/texts) |
| `notices` | `list-stale`, `resource-filter-error`, `resource-filter-note`, `resource-select-missing`, `resource-extra-banner`, `bulk-note` (same ids) |
| selected-row actions | `rowActionsNode` (today `w-full` under the header, `ResourceTable.tsx:1166`) moves to the **first line of `notices`**, rendered only while a row is selected. Accepted: it may add one line when a row is selected (an explicit user action, and it is the existing behaviour); the bulk strip itself never moves. |
| page error | `resource-page-error` (`ResourceTable.tsx:1259`, shown below the body when a later page fails) stays after `children`, unchanged. |
| `selectable` / `bulk` | `bulk !== undefined` / the `BulkBar` when `bulkItems.length > 0` |
| `state` | `deriveListState(...)` mapped from the current `load` phase; `ListFrame` only wraps the body, the virtualised table and its scroll container are unchanged |

Pinned ids map exactly: `resource-title`, `resource-count`, `resource-loading`, `resource-empty`, `resource-no-match`, `resource-error`. `resource-view` (with `onKeyDown`, `data-activity`), `resource-scroll` and the key handlers stay on ResourceTable's own outer wrapper, which keeps its `flex min-h-0 flex-1 flex-col`; `ListFrame` renders inside it. To avoid double padding, `ListFrame` gets one more optional prop `bare?: boolean` (drops its `p-3`/`gap-2` root classes; default false keeps `ListFrame.test.tsx` green) and ResourceTable passes `bare`. The wrapper keeps `p-3 gap-2`.

`ResourceTable` wide/density: generic tables have no density control, so the group is `Refresh, Columns, Wide`; Pods is `Refresh, Columns, Density`. Fixed order, no shared helper component (YAGNI). The order is covered by the ListFrame order test and ui-ux.md.

## 10. Tab names (slice 44-3)

`tabTitleParts` is **unchanged** (`tabTitle.test.ts` uses `toEqual` on whole objects). New export in `ui/src/lib/shell/tabTitle.ts`:

```ts
/** Full kind name for the tab's small line: `Deployments`, `ConfigMaps`, `Pods`; tool tabs keep their label (`Logs`, `Terminal`, `Settings`). Never abbreviated. */
export function tabKindLabel(activity: Activity): string;
```

`TabStrip.tsx:386` (after the G1 sync; CS-46 added `frameOwnsClose`, leave it untouched) renders `tabKindLabel(activity)` instead of `parts.kindShort`; the tab `title` and sr-only text are unchanged. `kindMeta.ts` `short`/`SHORT_KIND_MAX` stay (CliBar and palette still use them).
Tab kind label rules: `workloads` → `kindTitle(null,"pods")`; `resources` and `obj/<gvr>@…` → `kindTitle(null, <resource of gvr>)`; unparseable → `Resources`; `logs` → `Logs`; `terminal` → `Terminal`; other tools → `toolKindMeta(kind).label`.

## 11. Security and data

No IPC added (reuses `listResourceTable`, read-only). Event `reason`/`message` are cluster data: text nodes and `title` attributes only, never HTML. No logging, no storage. No Zone A/B file touched.
