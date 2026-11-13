/**
 * ResourceTable (CS-13a-2) — body of a `resources` activity: the generic,
 * server-side-Table list of any listable kind (built-in or CRD).
 * openspec/changes/cs-13a-2-generic-table/design.md §ResourceTable (frozen;
 * tests `ResourceTable.test.tsx`, `App.resources.test.tsx`).
 *
 * Model = `lib/discovery/view.ts` (target, filter plan, local filter/sort,
 * load reducer, texts) over `lib/discovery/table.ts` (CS-13a-1). This file
 * only renders and sequences requests.
 *
 * ## Requests
 * - `resourceTargetOf(activity) === null` → `resource-invalid` (role
 *   "alert", text `Invalid resource type`) and ZERO calls.
 * - Mount: `start {keep:false}` + ONE `listTable(listArgsOf(target, plan,
 *   null))` with the plan of the empty filter. `discover` is NOT called on
 *   mount (Rust resolves the scope from its own discovery cache).
 * - At most ONE request in flight. After every settled page, while
 *   `wantsAutoPage(load)`: `next` + `listTable(... table.continueToken)`.
 *   Responses are dispatched with the `gen` they were requested under (late
 *   pages after Refresh / filter change are dropped by the reducer).
 * - Refresh (`resource-refresh` button, or `r` on the view — see Keys):
 *   `start {keep:true}` (rows stay visible) + first page with the CURRENT
 *   plan. A new server query (filter apply whose namespace / allNamespaces /
 *   labelSelector / fieldSelector differ from the applied ones): `start
 *   {keep:false}` + first page. A filter apply that only changes local terms,
 *   sort or wide: NO request.
 * - `loadMoreGate(load) !== null` → `resource-load-more` (role "status")
 *   with `loadMoreText(gate)` and button `resource-load-more-button`
 *   ("Load more") → `next` + exactly ONE page.
 *
 * ## Layout (DOM order)
 * Root `resource-view` (class `resource-view`, `onKeyDown` below) →
 * header row: `resource-title` (= `target.gvrKey`), `resource-scope`
 * (`scopeLabel(table)`; only once a table exists), `resource-freshness`
 * (`freshnessText(fetchedAtMs, now())`, re-rendered by a 1 s interval),
 * `resource-wide` (`<button aria-pressed>` "Wide" — toggles `-o wide`; wide
 * columns = toggle OR `plan.wide`), `resource-refresh` ("Refresh") →
 * `FilterBar` with `ariaLabel = "Filter <resource>"`, `appliedText`,
 * `serverError` (= the single line of a `selector` error view, else null),
 * NO `kubectlTarget` (Copy-as-kubectl is pods-only) →
 * `resource-filter-error` (role "alert") when `planResourceFilter` fails —
 * the previous filter stays applied →
 * `resource-filter-note` (role "status") when `missingFilterColumns` is
 * non-empty: `No column named <a>, <b> in this table — that condition
 * matches nothing` →
 * body (exactly one of):
 *   - `resource-loading` (aria-busy="true", skeleton rows) while
 *     `phase === "loading"` and no table is kept;
 *   - `resource-error` (role "alert"): `describeResourceError(...)`
 *     title + lines (text only) + one button per action:
 *     `resource-retry` "Retry" (new first page), `resource-refresh-discovery`
 *     "Refresh resource list" (`discover(clusterId, true)` once, then a new
 *     first page — whatever discover returns or throws), `resource-reload`
 *     "Reload" (new first page). A `selector` error (action `null`) ALSO
 *     feeds FilterBar's `serverError`;
 *   - `resource-empty` (`emptyText(target, table)`) when the table has 0 rows;
 *   - `resource-no-match` (`No rows match the filter`) when the local filter
 *     leaves 0 of > 0 rows;
 *   - the grid.
 * → `resource-page-error` (role "alert") for a failed NEXT page: title +
 *   lines + `resource-reload` ("Reload") → rows stay.
 * → `resource-truncated` (role "status") when `table.truncated`:
 *   `List truncated — showing the first <n> rows`;
 *   `resource-truncated-columns` (role "status") when
 *   `table.truncatedColumns`: `Some columns were dropped (more than 32)`.
 * → `resource-load-more` (above) → `resource-count` (`<shown> of <loaded>
 *   rows` when the local filter hides rows, else `<loaded> rows` —
 *   exactly `1 row` when one row is loaded and none is hidden).
 *
 * ## Grid
 * `resource-scroll`: focusable (`tabIndex=0`), class `resource-grid`,
 * `role="grid"`, `aria-label="<resource>"`, `aria-activedescendant` = id of
 * the selected row (absent when none). `<table>`: header cells `<th>` = an
 * optional `Namespace` FIRST (`showNamespaceColumn(table)`), then
 * `visibleColumns(columns, wide)` names (each `title` = column
 * description). Rows (`data-testid="resource-row"`, `id` =
 * `resource-row-<index in displayed rows>`, `aria-selected` "true" only on
 * the selected row): namespace cell (when shown) then `cellText(cells[i])`
 * for each visible index. Displayed rows = `sortResourceRows(
 * filterResourceRows(table.rows, columns, visible, plan.terms, now()),
 * plan.sort)`. Virtualized exactly like PodsTable (same jsdom seam:
 * zero-height rect → `viewportHeight`, default 600; row height 30; overscan
 * 10) — 2 000 rows never render 2 000 `<tr>`.
 * Every cluster string (column names/descriptions, cells, names,
 * namespaces, error text) renders as TEXT only — never as HTML.
 *
 * ## Keys (view-local — ui-shell §6.3 `handledBy: "view"`)
 * On the root, ignored when the target is an `<input>`/`<textarea>`/
 * `<select>`, and when Ctrl/Meta/Alt is held:
 * `/` → focus the filter input (preventDefault); `r` → Refresh.
 * On `resource-scroll` only (target === the grid):
 * `rowMoveForKey` → `moveSelection` over displayed row keys (`rowKey` of
 * table.ts) + scroll into view; `Escape` with an applied filter → clear it
 * (as FilterBar's Esc); `rowActionForKey` with a selected row →
 * `resource-row-hint` (role "status") = `notAvailableHint(action)` (no
 * generic describe/YAML IPC exists yet — Q1), cleared by the next handled
 * key or after `ROW_HINT_MS`. Click on a row selects it and focuses the grid.
 * Selection is keyed by `rowKey`, reconciled when rows change
 * (`reconcileSelection`).
 */
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage } from "../lib/api";
import type { Activity } from "../lib/shell/activity";

export type ListTableFn = (args: ListTableArgs) => Promise<ResourceTablePage>;
export type DiscoverFn = (clusterId: string, refresh: boolean) => Promise<ClusterDiscovery>;

export type ResourceTableProps = {
  activity: Activity;
  /** Default: `listResourceTable` from `lib/api`. */
  listTable?: ListTableFn;
  /** Default: `discoverResources` from `lib/api`. */
  discover?: DiscoverFn;
  /** Virtualizer viewport (px); default 600 (PodsTable's). */
  viewportHeight?: number;
  /** Clock for freshness / `age` filters; default `Date.now`. */
  now?: () => number;
};

/** Stub (CS-13a-2 [red]) — the implementer renders the contract above. */
export default function ResourceTable({ activity }: ResourceTableProps) {
  return <div data-testid="resource-view" className="resource-view" data-activity={activity.id} />;
}
