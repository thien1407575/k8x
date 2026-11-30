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
 * header row: `resource-title` (= `target.gvrKey`), `resource-count`
 * (`<shown> of <loaded> rows` when the local filter hides rows, else
 * `<loaded> rows` — exactly `1 row` when one row is loaded and none is
 * hidden; CS-21-1 moved it next to the title), `resource-scope`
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
 * → `resource-load-more` (above).
 *
 * ## Grid
 * `resource-scroll`: focusable (`tabIndex=0`), class `resource-grid`,
 * `role="grid"`, `aria-label="<resource>"`, `aria-activedescendant` = id of
 * the selected row (absent when none; CS-35: `rowDomId("resource-row",
 * stableRowKey(row))`, never an index). `<table>`: header cells `<th>` = an
 * optional `Namespace` FIRST (`showNamespaceColumn(table)`), then
 * `visibleColumns(columns, wide)` names (each `title` = column
 * description). Rows (`data-testid="resource-row"`, `id` =
 * `rowDomId("resource-row", stableRowKey(row))` (CS-35 35-1), `aria-selected` "true" only on
 * the selected row): namespace cell (when shown) then `cellText(cells[i])`
 * for each visible index. Displayed rows = `sortResourceRows(
 * filterResourceRows(table.rows, columns, visible, plan.terms, now()),
 * plan.sort)`. Virtualized exactly like PodsTable (same jsdom seam:
 * zero-height rect → `viewportHeight`, default 600; row height 30; overscan
 * 10) — 2 000 rows never render 2 000 `<tr>`.
 * Every cluster string (column names/descriptions, cells, names,
 * namespaces, error text) renders as TEXT only — never as HTML.
 *
 * ## Extra usage columns (CS-29a slice 29-4 —
 * openspec/changes/cs-29-metrics; test `ResourceTable.usage.test.tsx`)
 * Optional prop `extraColumns?: ResourceExtraColumns` (type in
 * `lib/metrics/nodeUsage.ts`; absent ⇒ the CS-13a-2 table is unchanged).
 * One `<th scope="col" title>` per header, appended AFTER the server
 * columns; `sortable` headers wrap their label in a `<button type="button"
 * data-testid="resource-sort-<id>">` and the `<th>` carries `aria-sort`
 * (`none` | `ascending` | `descending`); non-sortable headers have neither.
 * Each row gets one `<td data-testid="resource-extra-<id>" title>` per
 * header — text only, never HTML. A header click cycles asc → desc → off
 * on that column (another column starts ascending on it); the sort is
 * LOCAL (no new request), numeric on `sortValue` (never the cell text),
 * `null` last in BOTH directions, ties keep server order. `initialSort`
 * opens the table pre-sorted (view.topNodes: CPU desc). `banner` (string)
 * renders ONE `resource-extra-banner` (role="status") before the grid;
 * null/absent ⇒ nothing.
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
 * key or after `ROW_HINT_MS`. With `onRowAction` (CS-21-2a): Enter/y/d call
 * it instead of the hint; other action keys keep the hint. Click on a row
 * selects it and focuses the grid (with `onRowAction`: also `"inspect"`).
 * Selection is keyed by `rowKey`, reconciled when rows change
 * (`reconcileSelection`).
 *
 * ## Go-to select (CS-16b — openspec/changes/cs-16b-resource-goto/design.md
 * §ResourceTable; tests `ResourceTable.select.test.tsx`)
 * Optional prop `select: TableSelect | null` (absent/null ⇒ CS-13a-2
 * behavior, no extra DOM). A `token` is PENDING until applied once in this
 * mount; a new `token` makes it pending again. While pending, whenever the
 * displayed rows change: the FIRST displayed row with `row.name ===
 * select.name` and (`select.namespace === null` or `row.namespace ===
 * select.namespace`) becomes the selected row, is scrolled into view, and
 * `resource-scroll` receives focus — then the token is applied. While
 * pending and NOT found once loading has settled (`phase === "ready"`,
 * nothing pending, no auto-page wanted) → `resource-select-missing` (role
 * "status", text `<name> is not in the loaded rows`) placed right before
 * the body; it disappears when the token is applied (e.g. after Load more
 * / Refresh brings the row) or `select` changes. The name renders as text.
 */
import { Fragment, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual";
import { discoverResources, listResourceTable } from "../lib/api";
import type { ClusterDiscovery, ListTableArgs, ResourceTablePage, TableColumn, TableRow } from "../lib/api";
import { EMPTY_FILTER, parseFilter, type FilterAst } from "../lib/filter/parse";
import { startPoll, type PollStatus } from "../lib/live/poll";
import type { Activity } from "../lib/shell/activity";
import { rowKey, showNamespaceColumn, visibleColumns, type TableState } from "../lib/discovery/table";
import {
  describeResourceError,
  emptyText,
  filterResourceRows,
  freshnessText,
  initialLoad,
  listArgsOf,
  loadMoreGate,
  loadMoreText,
  loadReducer,
  missingFilterColumns,
  planResourceFilter,
  resourceTargetOf,
  scopeLabel,
  sortResourceRows,
  wantsAutoPage,
  type LoadEvent,
  type OkPlan,
  type ResourceLoad,
} from "../lib/discovery/view";
import { isNumericColumnType } from "../lib/table/numeric";

const MONO_COLUMN_RE = /^(uid|ip|cluster-ip|external-ip|image|pod ip|host ip)$/i;
/** CS-45: mono only for the name column and id-like columns; everything else is sans. */
export function isMonoColumn(name: string): boolean {
  return name === "Name" || MONO_COLUMN_RE.test(name);
}
import { compareUsage, type ResourceExtraColumns, type UsageSortDir } from "../lib/metrics/nodeUsage";
import { notAvailableHint, rowActionForKey, rowMoveForKey, type RowAction } from "../lib/table/rowKeys";
import { moveSelection, reconcileSelection } from "../lib/table/selection";
import { rowDomId, stableRowKey } from "../lib/table/rowId";
import { applyColumnPrefs } from "../lib/table/columns";
import { loadColumnPrefs, resetColumnPrefs, saveColumnPrefs, type ColumnPrefs } from "../lib/layout/columnPrefs";
import { ariaSortOf, nextSort, sortTableRows, type HeaderSort, type SortCycleSetting, type SortType } from "../lib/table/sortCycle";
import { TONE_RANK, toneOfReady, toneOfStatus, type Tone } from "../lib/table/statusTone";
import { workloadKindOf, type WorkloadHealth, type WorkloadKind } from "../lib/inspect/workload/health";
import { rowHealthOf } from "../lib/inspect/workload/rowHealth";
import { warningsFor } from "../lib/inspect/workload/related";
import { useWarningEvents, type WarningEvents } from "../lib/inspect/workload/useWarningEvents";
import HealthChip from "./inspector/workload/HealthChip";
import { bulkKindsFor, type BulkItem } from "../lib/mutation/bulk";
import type { ResourceRef } from "../lib/mutation/mutation";
import FilterBar from "./FilterBar";
import Icon from "./icons/Icon";
import IconButton from "./icons/IconButton";
import ColumnsMenu from "./list/ColumnsMenu";
import { RowMenuButton, type RowMenuConfig } from "./list/RowMenu";
import { defaultColumnIndices, eventsDefaultSort, type UsageBar } from "../lib/table/extras";
import BulkBar, { BulkHeaderCheckbox, BulkRowCheckbox, useBulkSelection, type BulkConfig } from "./list/BulkBar";
import ListFrame from "./list/ListFrame";
import { displayCell, EMPTY_GLYPH } from "../lib/table/emptyGlyph";
import { filterPlaceholder, kindTitle } from "../lib/nav/kindTitle";
import { ROW_HINT_MS } from "./PodsTable";

export type ListTableFn = (args: ListTableArgs) => Promise<ResourceTablePage>;
export type DiscoverFn = (clusterId: string, refresh: boolean) => Promise<ClusterDiscovery>;

/** CS-29a (29-4): the extra-columns contract lives in `lib/metrics/nodeUsage`. */
export type { ResourceExtraColumns } from "../lib/metrics/nodeUsage";

/** CS-35 G2 H2 (35-9): Node CPU/Memory bar; extends the 29-4 extra-columns contract locally. */
export type ExtraColumnsWithBars = ResourceExtraColumns & {
  bar?: (row: { name: string; namespace: string | null }, columnId: string) => UsageBar | null;
};

export type ResourceTableProps = {
  activity: Activity;
  /**
   * CS-43 (G1 B-3): empty-list CTA. When given and the empty list is a
   * namespaced kind pinned to one namespace, a `Show all namespaces` text
   * button calls it. Absent ⇒ no button.
   */
  onShowAllNamespaces?: () => void;
  /** Default: `listResourceTable` from `lib/api`. */
  listTable?: ListTableFn;
  /** Default: `discoverResources` from `lib/api`. */
  discover?: DiscoverFn;
  /** Virtualizer viewport (px); default 600 (PodsTable's). */
  viewportHeight?: number;
  /** Clock for freshness / `age` filters; default `Date.now`. */
  now?: () => number;
  /** CS-16b — row to select once listed (go-to object). */
  select?: TableSelect | null;
  /**
   * CS-12-2 (cs-12-mutations design §4.5 / ui-ux §2.2): an additive slot for
   * the SELECTED row's actions, rendered on its own line in the header row
   * (App passes `ResourceActions`). Absent, or no row selected ⇒ nothing
   * extra is rendered (the CS-13a-2 contract is unchanged).
   */
  rowActions?: (row: TableRow) => ReactNode;
  /**
   * CS-22-4 (cs-22-workload-ops ui-ux §1/Q2): additive docked panel rendered
   * to the RIGHT of the table region (the rollout panel, 430 px wide), inside
   * the ResourceTable area — NOT the app right zone (22-6 moves it into the
   * Inspector after CS-21). Absent ⇒ the render is unchanged.
   */
  sidePanel?: ReactNode;
  /**
   * CS-21-2a (openspec/changes/cs-21-nav-inspector/design.md §21-2a): row
   * action handler. When given: `Enter` calls `("inspect", row)`, `y`
   * `("yaml", row)`, `d` `("describe", row)` for the selected row, and a plain
   * click on a row (not on a button) selects it AND calls `("inspect", row)`.
   * Other letter keys keep `notAvailableHint`. Absent: CS-13a-2 unchanged.
   * R4 (kickoff 21-2a.1): the additive 3rd argument is the table's CURRENTLY
   * RENDERED columns (`visibleColumns` per the wide toggle, in render order,
   * WITHOUT the optional `Namespace` column) — the App captures it as the
   * inspector overview snapshot.
   */
  onRowAction?: (
    action: RowAction,
    row: TableRow,
    columns?: readonly TableColumn[],
    /** CS-48: the table's FULL server column list, aligned 1:1 with `row.cells` (the 3rd arg keeps its meaning). */
    allColumns?: readonly TableColumn[],
  ) => void;
  /**
   * CS-21-2a (R3, kickoff 21-2a.1): called with the newly selected row when a
   * move key (`rowMoveForKey`) CHANGES the selection — never on mount, never
   * on click, never when the selection stays the same. Absent ⇒ unchanged.
   * App uses it to retarget an open inspector after a 150 ms debounce.
   */
  onSelectionChange?: (row: TableRow) => void;
  /**
   * CS-29a (29-4): optional extra (usage) columns appended after the server
   * columns, with LOCAL header sort (asc → desc → off), an optional
   * `initialSort` (opens pre-sorted) and a `banner` line before the grid.
   * Absent ⇒ the CS-13a-2 contract is unchanged (see the doc section above).
   */
  extraColumns?: ExtraColumnsWithBars;
  /**
   * CS-35 (35-8): opt-in bulk actions. Given AND the kind supports a bulk action
   * (`bulkKindsFor`): a checkbox column (header = tri-state over the FILTERED rows) and a
   * `BulkBar` while rows are checked. Absent ⇒ the table is unchanged (no extra column).
   */
  bulk?: BulkConfig;
  /** CS-35 G2 H1: `table.sortCycle` from the settings snapshot; absent = threeState (asc, desc, off). */
  sortCycle?: SortCycleSetting;
  /** CS-35 G2 H2 (35-6): row action menu per row (RBAC from `access`); absent = no extra column. */
  rowMenu?: RowMenuConfig;
};

/**
 * CS-16b go-to target row. `namespace: null` = any namespace (cluster-scoped
 * kinds, or a table pinned to all namespaces). `token` changes per request so
 * re-running the same go-to on an already-open tab selects again.
 */
export type TableSelect = { namespace: string | null; name: string; token: number };

/** Row height (px) — PodsTable's compact density. */
const ROW_SIZE = 30;

/** CS-35 (35-2): tone → text colour class + icon. Never colour alone (P1). */
const TONE_VIEW: Record<Tone, { cls: string; icon: "check" | "warning" | "error" | "info" | "status-dot" }> = {
  // q3-2 (principle 1): healthy is neutral; icon + text stay (never colour alone).
  ok: { cls: "", icon: "check" },
  warn: { cls: "text-warn", icon: "warning" },
  err: { cls: "text-err", icon: "error" },
  info: { cls: "text-info", icon: "info" },
  neutral: { cls: "text-muted", icon: "status-dot" },
};

/** Column kinds that get the shared tone cell / age format / header sort type. */
function columnKind(name: string): "status" | "ready" | "age" | "plain" {
  const n = name.toLowerCase();
  if (n === "status" || n === "phase") return "status";
  if (n === "ready") return "ready";
  if (n === "age") return "age";
  return "plain";
}

/** Status / Ready cells: icon + raw text + colour. Other cells: plain text. */
function renderCell(columnName: string, value: string | null, kindKey = ""): ReactNode {
  const text = displayCell(value);
  // CS-35 (35-9): an Event of type Warning reads as a warning (icon + text + colour).
  if (kindKey === "v1/events" && columnName === "Type" && value === "Warning") {
    return (
      <span data-tone="warn" className={`inline-flex items-center gap-1.5 ${TONE_VIEW.warn.cls}`}>
        <Icon name={TONE_VIEW.warn.icon} className="shrink-0" />
        <span>{text}</span>
      </span>
    );
  }
  const kind = columnKind(columnName);
  if (kind !== "status" && kind !== "ready") return text;
  const tone = kind === "status" ? toneOfStatus(value) : toneOfReady(value);
  const view = TONE_VIEW[tone];
  return (
    <span data-tone={tone} className={`inline-flex items-center gap-1.5 ${view.cls}`}>
      <Icon name={view.icon} className="shrink-0" />
      <span>{text}</span>
    </span>
  );
}

function sortTypeOf(name: string, type: string): SortType {
  const kind = columnKind(name);
  if (kind === "status") return "status";
  if (kind === "age") return "age";
  if (kind === "ready" || isNumericColumnType(type)) return "number";
  return "text";
}

/** CS-47 (47-3): the synthetic list column of the five workload kinds (never an `extraColumns` entry). */
const HEALTH_COLUMN = "Health";

type HealthView = { table: TableState; healthIdx: number; healthOfRow: ReadonlyMap<TableRow, WorkloadHealth> };

/**
 * CS-47 (47-3, design §7): `table` plus one synthetic Health column before Age (last when there is no Age),
 * so column prefs, wide toggle, filter and header sort treat it like any column. Cell data only plus the
 * list's Warning events; a row whose cells give no opinion keeps an empty cell. Other kinds: unchanged.
 */
function withHealthColumn(table: TableState | null, kind: WorkloadKind | null, events: WarningEvents): HealthView | null {
  if (table === null || kind === null) return null;
  const at = table.columns.findIndex((c) => c.name.toLowerCase() === "age");
  const healthIdx = at < 0 ? table.columns.length : at;
  const names = table.columns.map((c) => c.name);
  const healthOfRow = new Map<TableRow, WorkloadHealth>();
  const rows = table.rows.map((r) => {
    const warnings =
      events.status === "ready" ? warningsFor(events.columns, events.rows, { kind, name: r.name, namespace: r.namespace ?? null }) : null;
    const h = rowHealthOf(kind, names, r.cells, warnings);
    const cells = [...r.cells];
    while (cells.length < healthIdx) cells.push(null);
    cells.splice(healthIdx, 0, h === null ? null : h.label);
    const next: TableRow = { ...r, cells };
    if (h !== null) healthOfRow.set(next, h);
    return next;
  });
  const columns = [...table.columns];
  columns.splice(healthIdx, 0, { name: HEALTH_COLUMN, type: "string", format: "", priority: 0, description: "Workload health from the list cells and recent Warning events" });
  return { table: { ...table, columns, rows }, healthIdx, healthOfRow };
}

/** Health cell: chip (icon + text + tone) or the empty glyph when the row gives no opinion. */
function renderHealthCell(h: WorkloadHealth | undefined): ReactNode {
  if (h === undefined) return displayCell(null);
  return <HealthChip tone={h.tone} label={h.label} title={h.reasons.length > 0 ? h.reasons.join("; ") : undefined} />;
}

const HEALTH_TONE_RANK ={ err: TONE_RANK.err, warn: TONE_RANK.warn, info: TONE_RANK.info, ok: TONE_RANK.ok, muted: TONE_RANK.neutral } as const;

/** Header sort of the Health column: severity (`TONE_RANK`), rows without an opinion last in both directions. */
function sortByHealth(rows: readonly TableRow[], dir: "asc" | "desc", healthOfRow: ReadonlyMap<TableRow, WorkloadHealth>): TableRow[] {
  const sign = dir === "asc" ? 1 : -1;
  const text = (s: string | null | undefined): string => (s ?? "").toLowerCase();
  return [...rows].sort((a, b) => {
    const ha = healthOfRow.get(a);
    const hb = healthOfRow.get(b);
    if (ha === undefined || hb === undefined) return ha === hb ? 0 : ha === undefined ? 1 : -1;
    const c = sign * (HEALTH_TONE_RANK[ha.tone] - HEALTH_TONE_RANK[hb.tone]);
    if (c !== 0) return c;
    const ns = text(a.namespace).localeCompare(text(b.namespace));
    return ns !== 0 ? ns : text(a.name).localeCompare(text(b.name));
  });
}

/** CS-35 (35-4): one page per namespace (requested order) -> one page, rows de-duplicated by uid. */
function mergeNamespacePages(pages: readonly ResourceTablePage[]): ResourceTablePage {
  const first = pages[0];
  // De-dup by uid, the LAST occurrence wins (it keeps its later position).
  const byKey = new Map<string, TableRow>();
  for (const p of pages) {
    for (const r of p.rows) {
      const key = r.uid ?? `${r.namespace ?? ""}/${r.name}`;
      byKey.delete(key);
      byKey.set(key, r);
    }
  }
  const rows = [...byKey.values()];
  return {
    ...first,
    namespace: null,
    rows,
    continueToken: null,
    remainingItemCount: null,
    truncatedRows: pages.some((p) => p.truncatedRows),
    truncatedColumns: pages.some((p) => p.truncatedColumns),
  };
}

/** Placeholder plan for an invalid target (never requested). */
const FALLBACK_PLAN: OkPlan = {
  ok: true,
  namespace: null,
  allNamespaces: true,
  labelSelector: null,
  fieldSelector: null,
  terms: [],
  sort: null,
  wide: false,
};

export default function ResourceTable({
  activity,
  listTable = listResourceTable,
  discover = discoverResources,
  viewportHeight = 600,
  now = Date.now,
  select = null,
  rowActions,
  sidePanel,
  onRowAction,
  onSelectionChange,
  extraColumns,
  bulk,
  sortCycle = "threeState",
  rowMenu,
  onShowAllNamespaces,
}: ResourceTableProps) {
  const target = resourceTargetOf(activity);

  // ---- load state machine -------------------------------------------------
  // `loadRef` + a synchronous dispatch wrapper (not useReducer): the new
  // `gen` must be readable immediately when tagging a request, and late
  // responses are dropped by the reducer even within one tick.
  const [load, setLoad] = useState<ResourceLoad>(initialLoad);
  const loadRef = useRef(load);
  const mountedRef = useRef(true);
  const dispatch = (event: LoadEvent): ResourceLoad => {
    const next = loadReducer(loadRef.current, event);
    loadRef.current = next;
    if (mountedRef.current) setLoad(next);
    return next;
  };

  // ---- applied filter -----------------------------------------------------
  const [appliedText, setAppliedText] = useState("");
  const [appliedPlan, setAppliedPlan] = useState<OkPlan>(() => {
    const t = resourceTargetOf(activity);
    if (t === null) return FALLBACK_PLAN;
    const p = planResourceFilter(EMPTY_FILTER, t);
    return p.ok ? p : FALLBACK_PLAN;
  });
  const planRef = useRef(appliedPlan);
  const [filterError, setFilterError] = useState<string | null>(null);
  const [wideToggle, setWideToggle] = useState(false);

  // ---- per-kind column prefs (CS-35 35-3), saved in UI state --------------------
  const kindKey = target?.gvrKey ?? "";
  const [prefsState, setPrefsState] = useState<{ kind: string; prefs: ColumnPrefs }>(() => ({
    kind: kindKey,
    prefs: loadColumnPrefs(kindKey),
  }));
  // A different kind in the same instance reloads ITS prefs (during render, like selection).
  const colPrefs = prefsState.kind === kindKey ? prefsState.prefs : loadColumnPrefs(kindKey);
  if (prefsState.kind !== kindKey) setPrefsState({ kind: kindKey, prefs: colPrefs });
  const updateColPrefs = (next: ColumnPrefs): void => {
    setPrefsState({ kind: kindKey, prefs: next });
    saveColumnPrefs(kindKey, next);
  };

  // ---- freshness tick (1 s) -----------------------------------------------
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setTick((t) => t + 1), 1000);
    return () => window.clearInterval(id);
  }, []);

  // CS-47 (47-3): one Warning-events refetch per FIRST page that lands after the mount page (poll, refresh,
  // reload, filter change) - never per auto-paged `next` page.
  const [healthTick, setHealthTick] = useState(0);
  const firstPageSeenRef = useRef(false);
  const bumpHealthTick = (): void => {
    if (!firstPageSeenRef.current) {
      firstPageSeenRef.current = true;
      return;
    }
    if (mountedRef.current) setHealthTick((t) => t + 1);
  };

  // ---- request sequencing ---------------------------------------------------
  const requestPage = (args: ListTableArgs, gen: number): void => {
    void listTable(args).then(
      (page) => {
        dispatch({ type: "page", gen, page, atMs: now() });
      },
      (err: unknown) => {
        dispatch({ type: "failed", gen, error: err });
      },
    );
  };
  // CS-35 (35-4): `-n a,b` fans out in the UI, one `listTable` per namespace (max
  // MAX_NAMESPACE_SUBSET, enforced by the filter parser). Rows are merged in the requested
  // namespace order and de-duplicated by uid; the merged page has no continue token.
  const nsRef = useRef<string[] | null>(null);
  const [nsList, setNsList] = useState<string[] | null>(null);
  const fetchFirst = (plan: OkPlan): Promise<ResourceTablePage> => {
    if (target === null) return Promise.reject(new Error("no target"));
    const base = listArgsOf(target, plan, null);
    const names = nsRef.current;
    if (names === null) return listTable(base);
    return Promise.all(names.map((ns) => listTable({ ...base, namespace: ns, allNamespaces: false }))).then(
      (pages) => mergeNamespacePages(pages),
    );
  };
  const requestFirst = (plan: OkPlan, keep: boolean): void => {
    if (target === null) return;
    const started = dispatch({ type: "start", keep });
    const gen = started.gen;
    void fetchFirst(plan).then(
      (page) => {
        dispatch({ type: "page", gen, page, atMs: now() });
        bumpHealthTick();
      },
      (err: unknown) => {
        dispatch({ type: "failed", gen, error: err });
      },
    );
  };

  // CS-35 (35-5a): background refresh every POLL_INTERVAL_MS. Rows stay; a failed
  // refresh never replaces them (no reducer `failed` event) and only raises the stale banner.
  const [pollStatus, setPollStatus] = useState<PollStatus | null>(null);
  const pollFetchRef = useRef<() => Promise<void>>(async () => {});
  pollFetchRef.current = async () => {
    const before = loadRef.current;
    if (target === null || before.pending !== null || before.phase === "loading") return;
    const page = await fetchFirst(planRef.current);
    const cur = loadRef.current;
    // A user-triggered request started meanwhile: its result wins.
    if (!mountedRef.current || cur.gen !== before.gen || cur.pending !== null) return;
    const started = dispatch({ type: "start", keep: true });
    dispatch({ type: "page", gen: started.gen, page, atMs: now() });
    bumpHealthTick();
  };
  useEffect(() => {
    const handle = startPoll({
      fetch: () => pollFetchRef.current(),
      onStatus: (s) => setPollStatus(s),
      now,
    });
    return () => handle.stop();
  }, []);
  const refresh = (): void => requestFirst(planRef.current, true);
  const reload = (): void => requestFirst(planRef.current, false);
  // "Refresh resource list": discover ONCE, then a new first page — whatever
  // discover returns or throws (Rust keeps its own discovery cache).
  const refreshDiscovery = (): void => {
    if (target === null) return;
    void discover(target.clusterId, true).then(
      () => requestFirst(planRef.current, false),
      () => requestFirst(planRef.current, false),
    );
  };

  // Mount: ONE first page with the empty-filter plan; NO discover call.
  // `startedRef` keeps it single under React StrictMode's dev double-mount.
  const startedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    if (startedRef.current) return;
    startedRef.current = true;
    requestFirst(planRef.current, false);
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Auto-paging (UXR-10): after every settled state, at most ONE next page
  // while below the threshold. Reads `loadRef` so a stale closure can never
  // double-issue (the reducer also refuses `next` while pending).
  useEffect(() => {
    const state = loadRef.current;
    if (target === null || state.table === null || !wantsAutoPage(state)) return;
    const started = dispatch({ type: "next" });
    if (started.pending !== "next") return;
    requestPage(listArgsOf(target, planRef.current, state.table.continueToken), started.gen);
  }, [load]);

  // Load more = exactly ONE page (the gate only exists past the threshold,
  // so the auto-page effect never continues it).
  const onLoadMore = (): void => {
    const state = loadRef.current;
    if (target === null || state.table === null) return;
    const started = dispatch({ type: "next" });
    if (started.pending !== "next") return;
    requestPage(listArgsOf(target, planRef.current, state.table.continueToken), started.gen);
  };

  // ---- filter application ---------------------------------------------------
  const applyPlan = (plan: OkPlan, text: string, namespaces: string[] | null = null): void => {
    const prev = planRef.current;
    const nsChanged = (namespaces?.join(",") ?? null) !== (nsRef.current?.join(",") ?? null);
    nsRef.current = namespaces;
    setNsList(namespaces);
    setPollStatus(null);
    const serverChanged =
      nsChanged ||
      plan.namespace !== prev.namespace ||
      plan.allNamespaces !== prev.allNamespaces ||
      plan.labelSelector !== prev.labelSelector ||
      plan.fieldSelector !== prev.fieldSelector;
    setFilterError(null);
    setAppliedText(text);
    setAppliedPlan(plan);
    planRef.current = plan;
    if (serverChanged) requestFirst(plan, false);
  };
  const onApplyFilter = (ast: FilterAst, text: string): void => {
    if (target === null) return;
    const plan = planResourceFilter(ast, target);
    if (!plan.ok) {
      // The previous filter stays applied; nothing is requested.
      setFilterError(plan.message);
      return;
    }
    applyPlan(plan, text, ast.scope !== null && ast.scope.kind === "namespaces" ? ast.scope.namespaces : null);
  };
  // Chip removal / Clear: rewrite the `-n` token of the applied text, then re-apply it.
  const onNamespaces = (next: readonly string[]): void => {
    const tokens = appliedText.split(" ").filter((t) => t !== "");
    const out: string[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const t = tokens[i];
      const inline = t.startsWith("-n=") || t.startsWith("--namespace=");
      if (t === "-n" || t === "--namespace") {
        i += 1;
      } else if (!inline) {
        out.push(t);
        continue;
      }
      if (next.length > 0) out.push(`-n ${next.join(",")}`);
    }
    const text = out.join(" ");
    const parsed = parseFilter(text);
    if (parsed.ok) onApplyFilter(parsed.ast, text);
  };
  const onClearFilter = (): void => {
    if (target === null) return;
    const plan = planResourceFilter(EMPTY_FILTER, target);
    if (plan.ok) applyPlan(plan, "");
  };

  // ---- displayed rows -------------------------------------------------------
  // CS-47 (47-3): workload lists get one synthetic Health column. One bounded, fail-soft Warning-events
  // read per scope (none for other kinds); it refetches when the list itself refreshes.
  const workloadKind = workloadKindOf(kindKey);
  const eventsNamespace = nsList !== null || appliedPlan.allNamespaces ? null : appliedPlan.namespace;
  const warningEvents = useWarningEvents({
    clusterId: target?.clusterId ?? "",
    namespace: eventsNamespace,
    tick: healthTick,
    enabled: workloadKind !== null && target !== null,
  });
  const healthView = useMemo(
    () => withHealthColumn(load.table, workloadKind, warningEvents),
    [load.table, workloadKind, warningEvents],
  );
  const table = healthView === null ? load.table : healthView.table;
  const healthIdx = healthView === null ? -1 : healthView.healthIdx;
  const effectiveWide = wideToggle || appliedPlan.wide;
  const visible = useMemo(
    () => (table === null ? [] : visibleColumns(table.columns, effectiveWide)),
    [table, effectiveWide],
  );
  // Columns actually rendered: `visible` (wide-aware defaults) shaped by the saved prefs.
  const shownCols = useMemo(
    () => {
      if (table === null) return [];
      // CS-35 (35-9): Job / CronJob open with their curated columns (Wide and saved prefs still win).
      const curated = effectiveWide ? null : defaultColumnIndices(kindKey, table.columns);
      // CS-47: the synthetic Health column is default-visible next to a curated set too (still hideable via prefs).
      const extras = curated !== null && healthIdx >= 0 ? [...curated, healthIdx].sort((a, b) => a - b) : curated;
      return applyColumnPrefs(table.columns.map((c) => c.name), extras ?? visible, colPrefs);
    },
    [table, visible, colPrefs, effectiveWide, kindKey, healthIdx],
  );
  const shownNames = table === null ? [] : shownCols.map((i) => table.columns[i].name);
  const onToggleColumn = (name: string): void => {
    const next = shownNames.includes(name) ? shownNames.filter((n) => n !== name) : [...shownNames, name];
    updateColPrefs({ visible: next, order: colPrefs.order });
  };
  const onMoveColumn = (name: string, dir: -1 | 1): void => {
    const at = shownNames.indexOf(name);
    const to = at + dir;
    if (at < 0 || to < 1 || to >= shownNames.length) return; // Name (0) stays first
    const order = [...shownNames];
    [order[at], order[to]] = [order[to], order[at]];
    updateColPrefs({ visible: colPrefs.visible, order });
  };
  const onResetColumns = (): void => {
    resetColumnPrefs(kindKey);
    setPrefsState({ kind: kindKey, prefs: loadColumnPrefs(kindKey) });
  };
  const serverRows = useMemo(() => {
    if (table === null) return [];
    return sortResourceRows(
      filterResourceRows(table.rows, table.columns, visible, appliedPlan.terms, now()),
      appliedPlan.sort,
    );
    // `tick` re-evaluates age filters / freshness every second.
  }, [table, visible, appliedPlan, tick]);

  // ---- extra-column local sort (CS-29a 29-4) ---------------------------------
  // One active extra sort; `initialSort` opens the table pre-sorted
  // (view.topNodes: CPU desc). LOCAL only — a header click never requests.
  const [extraSort, setExtraSort] = useState<{ id: string; dir: UsageSortDir } | null>(
    () => extraColumns?.initialSort ?? null,
  );
  // CS-35 (35-2): header sort of the server columns (3 states, aria-sort). One
  // active sort at a time: a click on either kind of header clears the other.
  const [headerSort, setHeaderSort] = useState<HeaderSort | null>(null);
  const onHeaderSortClick = (col: number, type: SortType): void => {
    setExtraSort(null);
    setHeaderSort((cur) => nextSort(cur, col, type, sortCycle));
  };
  const onExtraSortClick = (id: string): void => {
    setHeaderSort(null);
    setExtraSort((cur) => {
      if (cur === null || cur.id !== id) return { id, dir: "asc" };
      if (cur.dir === "asc") return { id, dir: "desc" };
      return sortCycle === "twoState" ? { id, dir: "asc" } : null;
    });
  };
  const displayed = useMemo(() => {
    // CS-35 (35-9): Events open newest first unless the user or the filter chose a sort.
    const dflt =
      kindKey === "v1/events" && headerSort === null && appliedPlan.sort === null && table !== null
        ? eventsDefaultSort(table.columns, serverRows)
        : serverRows;
    const base =
      headerSort === null
        ? dflt
        : healthView !== null && headerSort.col === healthIdx
          ? sortByHealth(serverRows, headerSort.dir, healthView.healthOfRow)
          : sortTableRows(serverRows, headerSort);
    if (extraColumns === undefined || extraSort === null) return base;
    const header = extraColumns.headers.find((h) => h.id === extraSort.id && h.sortable);
    if (header === undefined) return base;
    // Numeric on the RAW sortValue (never the cell text); `null` last in both
    // directions; Array#sort is stable ⇒ ties keep the server order.
    const decorated = base.map((row) => ({ row, value: extraColumns.sortValue(row, header.id) }));
    decorated.sort((a, b) => compareUsage(a.value, b.value, extraSort.dir));
    return decorated.map((d) => d.row);
  }, [serverRows, extraColumns, extraSort, headerSort, kindKey, appliedPlan.sort, table, healthView, healthIdx]);

  // CS-21-2a (R4): the columns actually rendered right now — `visible` indices
  // resolved against the table, in header order, WITHOUT the optional
  // Namespace column (it is not part of `visibleColumns`). Follows the wide
  // toggle (`effectiveWide`); rides the 3rd arg of `onRowAction` so the App
  // can snapshot the row's overview.
  const renderedColumns: readonly TableColumn[] = table === null ? [] : shownCols.map((i) => table.columns[i]);
  // CS-48 (design §3, B1): the SERVER column list, 1:1 with `row.cells` — never the CS-47
  // augmented list (synthetic Health column). 4th arg of `onRowAction`.
  const allColumns: readonly TableColumn[] = load.table === null ? [] : load.table.columns;

  // ---- selection (keyed by rowKey, reconciled during render) ----------------
  const keys = displayed.map(rowKey);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [prevDisplayed, setPrevDisplayed] = useState<TableRow[]>(displayed);
  if (displayed !== prevDisplayed) {
    const prevIndex = selectedKey === null ? -1 : prevDisplayed.findIndex((r) => rowKey(r) === selectedKey);
    setPrevDisplayed(displayed);
    setSelectedKey(reconcileSelection(keys, selectedKey, prevIndex));
  }
  const selectedIndex = selectedKey === null ? -1 : displayed.findIndex((r) => rowKey(r) === selectedKey);
  const selectedRow = selectedIndex >= 0 ? displayed[selectedIndex] : undefined;

  // ---- bulk selection (CS-35 35-8) ---------------------------------------------
  const bulkRefOf = (row: TableRow): ResourceRef | null =>
    target === null
      ? null
      : { group: target.group, version: target.version, resource: target.resource, namespace: row.namespace ?? null, name: row.name };
  const firstRef = table !== null && table.rows.length > 0 ? bulkRefOf(table.rows[0]) : null;
  const bulkOn = bulk !== undefined && firstRef !== null && bulkKindsFor([firstRef]).length > 0;
  const bulkAllKeys = useMemo(() => (table === null ? [] : table.rows.map(stableRowKey)), [table]);
  const bulkVisibleKeys = useMemo(() => displayed.map(stableRowKey), [displayed]);
  const multi = useBulkSelection(bulkVisibleKeys, bulkAllKeys, bulk?.hiddenRows ?? "unselect");
  const bulkItems: BulkItem[] = [];
  if (bulkOn && table !== null) {
    for (const row of table.rows) {
      const key = stableRowKey(row);
      const ref = bulkRefOf(row);
      if (multi.sel.has(key) && ref !== null) bulkItems.push({ key, target: ref });
    }
  }

  // ---- row-action hint (no generic row action exists yet — Q1) --------------
  const [hint, setHint] = useState<string | null>(null);
  const hintTimer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    },
    [],
  );
  const clearHint = (): void => {
    if (hintTimer.current !== null) {
      window.clearTimeout(hintTimer.current);
      hintTimer.current = null;
    }
    setHint(null);
  };
  const showHint = (text: string): void => {
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    setHint(text);
    hintTimer.current = window.setTimeout(() => {
      hintTimer.current = null;
      setHint(null);
    }, ROW_HINT_MS);
  };

  // ---- virtualizer (PodsTable's jsdom seam) ----------------------------------
  const scrollRef = useRef<HTMLDivElement>(null);
  const filterInputRef = useRef<HTMLInputElement>(null);
  const virtualizer = useVirtualizer({
    count: displayed.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ROW_SIZE,
    overscan: 10,
    initialRect: { width: 1024, height: viewportHeight },
    // jsdom seam (design.md §ResourceTable): zero-height rect → viewport.
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) =>
        cb(rect.height > 0 ? rect : { width: rect.width || 1024, height: viewportHeight }),
      ),
  });

  // ---- go-to select (CS-16b) --------------------------------------------------
  // A token is PENDING until applied once in this mount; a new token makes it
  // pending again. While pending, each change of the displayed rows gets ONE
  // animation frame to find the row (design ruling 8: the palette restores
  // focus synchronously on close — this deferred focus lands after it).
  const [appliedToken, setAppliedToken] = useState<number | null>(null);
  const pendingSelect = select !== null && select.token !== appliedToken ? select : null;
  const selectMatchIndex =
    pendingSelect === null
      ? -1
      : displayed.findIndex(
          (r) =>
            r.name === pendingSelect.name &&
            (pendingSelect.namespace === null || r.namespace === pendingSelect.namespace),
        );
  useEffect(() => {
    if (pendingSelect === null) return;
    const frame = window.requestAnimationFrame(() => {
      const index = displayed.findIndex(
        (r) =>
          r.name === pendingSelect.name &&
          (pendingSelect.namespace === null || r.namespace === pendingSelect.namespace),
      );
      if (index < 0) return; // stays pending — a later page may bring the row
      setSelectedKey(rowKey(displayed[index]));
      try {
        virtualizer.scrollToIndex(index, { align: "auto" });
      } catch {
        // jsdom has no layout — the selection still applies.
      }
      scrollRef.current?.focus();
      setAppliedToken(pendingSelect.token);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [pendingSelect, displayed, appliedToken]);

  // ---- keys -------------------------------------------------------------------
  /** View-local keys on the root: `/` focus filter, `r` Refresh. */
  const onViewKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "/") {
      e.preventDefault();
      filterInputRef.current?.focus();
    } else if (e.key === "r") {
      e.preventDefault();
      refresh();
    }
  };

  /** Grid keys act ONLY on the grid itself — never on a child. */
  const onGridKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.target !== e.currentTarget) return;
    const move = rowMoveForKey(e);
    if (move !== null) {
      e.preventDefault();
      clearHint();
      const next = moveSelection(keys, selectedKey, move, Math.max(1, Math.floor(viewportHeight / ROW_SIZE)));
      setSelectedKey(next);
      if (next !== null) {
        const index = keys.indexOf(next);
        if (index >= 0) {
          try {
            virtualizer.scrollToIndex(index, { align: "auto" });
          } catch {
            // jsdom has no layout — the selection still applies.
          }
        }
        // CS-21-2a (R3): a move that CHANGES the selection notifies the caller
        // (App retargets an open panel after 150 ms). Never on mount / click.
        if (next !== selectedKey) {
          const row = displayed.find((r) => rowKey(r) === next);
          if (row !== undefined) onSelectionChange?.(row);
        }
      }
      return;
    }
    if (e.key === "Escape" && bulkItems.length > 0) {
      e.preventDefault();
      multi.clear();
      return;
    }
    if (e.key === "Escape" && appliedText !== "") {
      e.preventDefault();
      clearHint();
      onClearFilter();
      return;
    }
    const action = rowActionForKey(e);
    if (action === null || selectedRow === undefined) return;
    e.preventDefault();
    clearHint();
    // CS-21-2a: with `onRowAction`, Enter/y/d reach the caller (inspect /
    // YAML / describe); every other action key keeps the CS-13a-2 hint.
    if (onRowAction !== undefined && (action === "inspect" || action === "yaml" || action === "describe")) {
      onRowAction(action, selectedRow, renderedColumns, allColumns);
      return;
    }
    showHint(notAvailableHint(action));
  };

  /** Click a row → select + focus the grid. CS-21-2a: `onRowAction` also
   *  opens the inspector for that row (single click, design §21-2a);
   *  absent prop keeps the CS-13a-2 click-to-select behavior. */
  const onRowClick = (e: MouseEvent<HTMLTableRowElement>, row: TableRow): void => {
    e.preventDefault();
    setSelectedKey(rowKey(row));
    scrollRef.current?.focus();
    if (onRowAction !== undefined) onRowAction("inspect", row, renderedColumns, allColumns);
  };

  // ---- derived view data --------------------------------------------------------
  const errorView = load.error !== null && target !== null ? describeResourceError(load.error, target) : null;
  const serverError = errorView !== null && errorView.kind === "selector" ? (errorView.lines[0] ?? null) : null;
  const missingColumns = table === null ? [] : missingFilterColumns(appliedPlan.terms, table.columns);
  const gate = loadMoreGate(load);
  const selectSettled = load.phase === "ready" && load.pending === null && !wantsAutoPage(load);
  const loaded = table === null ? 0 : table.rows.length;
  const shown = displayed.length;
  const countText = shown < loaded ? `${shown} of ${loaded} rows` : loaded === 1 ? "1 row" : `${loaded} rows`;
  // CS-12-2: the selected row's actions slot (no prop / no selection ⇒ null).
  const rowActionsNode = rowActions !== undefined && selectedRow !== undefined ? rowActions(selectedRow) : null;

  if (target === null) {
    return (
      <div data-testid="resource-view" className="resource-view" data-activity={activity.id}>
        <div data-testid="resource-invalid" role="alert" className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs text-err">
          Invalid resource type
        </div>
      </div>
    );
  }

  // ---- body (exactly one of: loading / error / empty / no-match / grid) --------
  let body: ReactNode;
  if (load.phase === "loading" && table === null) {
    body = (
      <div data-testid="resource-loading" aria-busy="true" className="flex flex-col gap-2 p-3">
        <span className="sr-only">Loading…</span>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
        ))}
      </div>
    );
  } else if (load.phase === "error" && errorView !== null) {
    // CS-35 (35-1): a forbidden list has no Retry (P18) — retrying cannot grant access.
    const action = errorView.kind === "forbidden" ? null : errorView.action;
    body = (
      <div data-testid="resource-error" role="alert" className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs">
        <p className="flex items-center gap-1 font-medium text-err">
          <Icon name="warning" className="shrink-0" />
          {errorView.title}
        </p>
        {errorView.lines.map((line, i) => (
          <p key={i} className="mt-1 text-muted">
            {line}
          </p>
        ))}
        {action !== null && (
          <div className="mt-3 flex justify-end">
            <button
              type="button"
              data-testid={
                action === "retry" ? "resource-retry" : action === "refreshDiscovery" ? "resource-refresh-discovery" : "resource-reload"
              }
              onClick={action === "refreshDiscovery" ? refreshDiscovery : reload}
              className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
            >
              {action === "retry" ? "Retry" : action === "refreshDiscovery" ? "Refresh resource list" : "Reload"}
            </button>
          </div>
        )}
      </div>
    );
  } else if (table !== null && table.rows.length === 0) {
    // CS-35 (35-4): the (empty) grid stays mounted so focus and the filter flow have a target.
    body = (
      <div data-testid="resource-scroll" tabIndex={0} role="grid" aria-label={target.resource} className="flex flex-1 flex-col outline-none">
        <div data-testid="resource-empty" className="flex flex-1 items-center justify-center p-8 text-sm text-muted">
          <div className="flex flex-col items-center gap-2">
            <span>{emptyText(target, table)}</span>
            {onShowAllNamespaces !== undefined && table.namespaced && table.namespace !== null && (
              <button
                type="button"
                data-testid="resource-show-all-namespaces"
                onClick={onShowAllNamespaces}
                className="rounded px-2 py-1 text-xs text-accent outline-none hover:underline focus-visible:ring-1 focus-visible:ring-accent"
              >
                Show all namespaces
              </button>
            )}
          </div>
        </div>
      </div>
    );
  } else if (table !== null && displayed.length === 0) {
    body = (
      <div data-testid="resource-scroll" tabIndex={0} role="grid" aria-label={target.resource} className="flex flex-1 flex-col outline-none">
        <div data-testid="resource-no-match" className="flex flex-1 items-center justify-center p-8 text-sm text-muted">
          No rows match the filter
        </div>
      </div>
    );
  } else if (table !== null) {
    const items = virtualizer.getVirtualItems();
    const totalSize = virtualizer.getTotalSize();
    const first = items[0];
    const lastItem = items[items.length - 1];
    const padTop = first ? first.start : 0;
    const padBottom = lastItem ? Math.max(0, totalSize - lastItem.end) : 0;
    const showNs = showNamespaceColumn(table);
    // Namespace sits right after Name (first column when the kind has no Name column).
    const nsAfter = shownCols.find((i) => table.columns[i].name === "Name") ?? -1;
    const nsHeader = (
      <th scope="col" className="px-2 py-1.5 font-medium" aria-sort={ariaSortOf(headerSort, -1)}>
        <button
          type="button"
          data-testid="resource-colsort-namespace"
          onClick={() => onHeaderSortClick(-1, "text")}
          className="hover:text-accent"
        >
          Namespace
        </button>
      </th>
    );
    const nsCell = (row: TableRow) => (
      <td className="whitespace-nowrap px-2 py-1 text-muted" title={row.namespace ?? undefined}>
        {row.namespace ?? ""}
      </td>
    );
    body = (
      <div
        data-testid="resource-scroll"
        ref={scrollRef}
        tabIndex={0}
        role="grid"
        aria-label={target.resource}
        aria-activedescendant={selectedRow !== undefined ? rowDomId("resource-row", stableRowKey(selectedRow)) : undefined}
        onKeyDown={onGridKeyDown}
        className="resource-grid min-h-0 min-w-0 flex-1 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-accent"
        style={{ height: viewportHeight }}
      >
        <table aria-rowcount={displayed.length + 1} className="w-max border-collapse text-xs">
          <thead className="sticky top-0 z-10 bg-bg2">
            <tr className="border-b border-border text-left text-muted">
              {bulkOn && (
                <th scope="col" className="w-8 px-2 py-1.5">
                  <BulkHeaderCheckbox visibleKeys={bulkVisibleKeys} sel={multi.sel} onToggleAll={multi.toggleAll} />
                </th>
              )}
              {showNs && nsAfter === -1 && nsHeader}
              {shownCols.map((i) => (
                <Fragment key={i}>
                  <th
                    scope="col"
                    className={`px-2 py-1.5 font-medium${isNumericColumnType(table.columns[i].type) ? " text-right" : ""}`}
                    title={table.columns[i].description}
                    aria-sort={ariaSortOf(headerSort, i)}
                  >
                    <button
                      type="button"
                      data-testid={`resource-colsort-${i}`}
                      onClick={() => onHeaderSortClick(i, sortTypeOf(table.columns[i].name, table.columns[i].type))}
                      className="hover:text-accent"
                    >
                      {table.columns[i].name}
                    </button>
                  </th>
                  {showNs && i === nsAfter && nsHeader}
                </Fragment>
              ))}
              {/* CS-29a (29-4): extra headers stay LAST, after the server
                  columns (also when the Wide toggle changes them). */}
              {extraColumns?.headers.map((h) => (
                <th
                  key={`extra-${h.id}`}
                  scope="col"
                  className="px-2 py-1.5 font-medium"
                  title={h.title}
                  aria-sort={
                    h.sortable
                      ? extraSort?.id === h.id
                        ? extraSort.dir === "asc"
                          ? "ascending"
                          : "descending"
                        : "none"
                      : undefined
                  }
                >
                  {h.sortable ? (
                    <button
                      type="button"
                      data-testid={`resource-sort-${h.id}`}
                      onClick={() => onExtraSortClick(h.id)}
                      className="hover:text-accent"
                    >
                      {h.label}
                    </button>
                  ) : (
                    h.label
                  )}
                </th>
              ))}
              {rowMenu !== undefined && (
                <th scope="col" className="w-10 px-2 py-1.5">
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {/* Top spacer (aria-hidden) — pushes the virtual window into place. */}
            <tr aria-hidden="true" style={{ height: padTop }} />
            {items.map((v) => {
              const row = displayed[v.index];
              if (!row) return null;
              const isSelected = rowKey(row) === selectedKey;
              return (
                <tr
                  key={rowKey(row)}
                  id={rowDomId("resource-row", stableRowKey(row))}
                  data-testid="resource-row"
                  aria-rowindex={v.index + 2}
                  aria-selected={isSelected}
                  onClick={(e) => onRowClick(e, row)}
                  style={{ height: ROW_SIZE }}
                  className={`group cursor-pointer border-b border-border/40${isSelected ? " bg-accent/10" : ""}`}
                >
                  {bulkOn && (
                    <td className="w-8 px-2 py-1">
                      <BulkRowCheckbox
                        label={row.namespace ? `${row.namespace}/${row.name}` : row.name}
                        checked={multi.sel.has(stableRowKey(row))}
                        onToggle={(shift) => multi.toggle(stableRowKey(row), shift)}
                      />
                    </td>
                  )}
                  {showNs && nsAfter === -1 && nsCell(row)}
                  {shownCols.map((i) => (
                    <Fragment key={i}>
                      <td
                        className={`${isMonoColumn(table.columns[i].name) ? "mono " : ""}px-2 py-1${isNumericColumnType(table.columns[i].type) ? " text-right" : ""}`}
                      >
                        {healthView !== null && i === healthIdx
                          ? renderHealthCell(healthView.healthOfRow.get(row))
                          : renderCell(table.columns[i].name, row.cells[i] ?? null, kindKey)}
                      </td>
                      {showNs && i === nsAfter && nsCell(row)}
                    </Fragment>
                  ))}
                  {/* CS-29a (29-4): one extra cell per header — text only. */}
                  {extraColumns?.headers.map((h) => {
                    const cell = extraColumns.cell(row, h.id);
                    const bar = extraColumns.bar?.(row, h.id) ?? null;
                    return (
                      <td
                        key={`extra-${h.id}`}
                        data-testid={`resource-extra-${h.id}`}
                        title={cell.title}
                        className="px-2 py-1"
                      >
                        {bar !== null && bar.kind === "bar" ? (
                          <span className="inline-flex items-center gap-2">
                            <span aria-hidden="true" className="inline-block h-1.5 w-16 rounded bg-panel2">
                              <span className="block h-1.5 rounded bg-accent" style={{ width: `${bar.percent}%` }} />
                            </span>
                            <span>{bar.label}</span>
                          </span>
                        ) : bar !== null ? (
                          <span title={bar.reason}>
                            <span aria-hidden="true">{EMPTY_GLYPH}</span>
                            <span className="sr-only">{`${bar.label}: ${bar.reason}`}</span>
                          </span>
                        ) : (
                          cell.text
                        )}
                      </td>
                    );
                  })}
                  {rowMenu !== undefined && (
                    <td className="px-2 py-0">
                      {(() => {
                        const ref = bulkRefOf(row);
                        return ref === null ? null : (
                          <RowMenuButton
                            config={rowMenu}
                            target={ref}
                            onOpen={() => onRowAction?.("inspect", row, renderedColumns, allColumns)}
                          />
                        );
                      })()}
                    </td>
                  )}
                </tr>
              );
            })}
            {/* Bottom spacer (aria-hidden) — keeps the scrollbar sized to the full set. */}
            <tr aria-hidden="true" style={{ height: padBottom }} />
          </tbody>
        </table>
      </div>
    );
  } else {
    body = null; // unreachable: phase "ready" always carries a table
  }

  // CS-44: friendly plural title (no discovery entry in scope here, so the kind is unknown).
  const listTitle = kindTitle(null, target.resource);

  const view = (
    <div
      data-testid="resource-view"
      className="resource-view flex min-h-0 flex-1 flex-col gap-2 p-3"
      data-activity={activity.id}
      onKeyDown={onViewKeyDown}
    >
      {/* CS-44 (44-1): the shared ListFrame header (title · count · scope · freshness ·
          filter · Refresh, Columns, Wide). The body keeps its own loading / error /
          empty / no-match markup (pinned ids, grid focus target), so the frame state is
          always "ready" and only wraps it. Test ids/texts unchanged. */}
      <ListFrame
        bare
        testIdPrefix="resource"
        title={listTitle}
        count={table !== null ? countText : ""}
        namespaces={nsList}
        onNamespaces={onNamespaces}
        meta={
          <>
            {table !== null && (
              <span data-testid="resource-scope" className="text-xs text-muted">
                {scopeLabel(table)}
              </span>
            )}
            <span data-testid="resource-freshness" className="text-xs text-faint">
              {freshnessText(load.fetchedAtMs, now())}
            </span>
          </>
        }
        filter={
          <FilterBar
            appliedText={appliedText}
            onApply={onApplyFilter}
            onClear={onClearFilter}
            serverError={serverError}
            inputRef={filterInputRef}
            ariaLabel={`Filter ${target.resource}`}
            placeholder={filterPlaceholder(listTitle)}
          />
        }
        controls={
          <>
            <IconButton icon="refresh" label="Refresh" data-testid="resource-refresh" onClick={refresh} />
            {table !== null && (
              <ColumnsMenu
                all={table.columns.map((c) => c.name)}
                shown={shownNames}
                onToggle={onToggleColumn}
                onMove={onMoveColumn}
                onReset={onResetColumns}
              />
            )}
            <IconButton
              icon="wide"
              label="Wide"
              data-testid="resource-wide"
              aria-pressed={effectiveWide}
              onClick={() => setWideToggle((w) => !w)}
            />
          </>
        }
        selectable={bulkOn}
        bulk={
          bulk !== undefined && bulkItems.length > 0 ? (
            <BulkBar
              clusterId={bulk.clusterId}
              items={bulkItems}
              access={bulk.access}
              ops={bulk.ops}
              threshold={bulk.threshold}
              isProduction={bulk.isProduction}
              onClear={multi.clear}
              onDone={(results) => {
                multi.remove(results.filter((r) => r.status === "done").map((r) => r.key));
                refresh();
              }}
            />
          ) : undefined
        }
        notices={
          <>
            {/* CS-12-2: the selected row's actions, first notice line (ui-ux §2.2). */}
            {rowActionsNode ? <div className="w-full">{rowActionsNode}</div> : null}

            {pollStatus !== null && pollStatus.kind === "stale" && (
              <div data-testid="list-stale" role="status" className="flex items-center gap-1 text-xs text-warn">
                <Icon name="warning" className="shrink-0" />
                Stale — refresh failed. Last updated{" "}
                {(pollStatus.lastOkMs ?? load.fetchedAtMs) === null
                  ? "never"
                  : new Date((pollStatus.lastOkMs ?? load.fetchedAtMs) as number).toLocaleTimeString()}
              </div>
            )}

            {multi.note !== null && (
              <div data-testid="bulk-note" role="status" className="text-xs text-muted">
                {multi.note}
              </div>
            )}

            {filterError !== null && (
              <div data-testid="resource-filter-error" role="alert" className="flex items-center gap-1 text-xs text-err">
                <Icon name="warning" className="shrink-0" />
                {filterError}
              </div>
            )}

            {missingColumns.length > 0 && (
              <div data-testid="resource-filter-note" role="status" className="text-xs text-muted">
                No column named {missingColumns.join(", ")} in this table — that condition matches nothing
              </div>
            )}

            {pendingSelect !== null && selectSettled && selectMatchIndex < 0 && (
              <div data-testid="resource-select-missing" role="status" className="text-xs text-muted">
                {pendingSelect.name} is not in the loaded rows
              </div>
            )}

            {/* CS-29a (29-4): list-level metrics-unavailable banner — ONE status
                line before the grid; rows stay listed. Text only, never HTML. */}
            {typeof extraColumns?.banner === "string" && (
              <div data-testid="resource-extra-banner" role="status" className="text-xs text-warn">
                {extraColumns.banner}
              </div>
            )}
          </>
        }
        state={{ kind: "ready" }}
      >
        {body}
      </ListFrame>

      {load.phase === "ready" && errorView !== null && (
        <div data-testid="resource-page-error" role="alert" className="rounded border border-err/40 bg-err/10 px-3 py-2 text-xs">
          <p className="flex items-center gap-1 font-medium text-err">
            <Icon name="warning" className="shrink-0" />
            {errorView.title}
          </p>
          {errorView.lines.map((line, i) => (
            <p key={i} className="mt-1 text-muted">
              {line}
            </p>
          ))}
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              data-testid="resource-reload"
              onClick={reload}
              className="rounded border border-border bg-panel px-3 py-1 text-fg hover:text-accent"
            >
              Reload
            </button>
          </div>
        </div>
      )}

      {table !== null && table.truncated && (
        <div data-testid="resource-truncated" role="status" className="text-xs text-warn">
          List truncated — showing the first {table.rows.length} rows
        </div>
      )}

      {table !== null && table.truncatedColumns && (
        <div data-testid="resource-truncated-columns" role="status" className="text-xs text-muted">
          Some columns were dropped (more than 32)
        </div>
      )}

      {gate !== null && (
        <div data-testid="resource-load-more" role="status" className="flex items-center gap-2 text-xs text-muted">
          <span>{loadMoreText(gate)}</span>
          <button
            type="button"
            data-testid="resource-load-more-button"
            onClick={onLoadMore}
            className="rounded border border-border px-2 py-0.5 text-fg hover:text-accent"
          >
            Load more
          </button>
        </div>
      )}

      {/* Row-action hint — last, below the grid so it is visible while the
          grid keeps focus (role="status" = polite). */}
      {hint !== null && (
        <div data-testid="resource-row-hint" role="status" className="border-t border-border bg-bg2/50 px-3 py-1 text-xs text-muted">
          {hint}
        </div>
      )}
    </div>
  );

  // CS-22-4: absent sidePanel ⇒ the exact previous render (no wrapper).
  if (sidePanel === undefined) return view;
  return (
    <div className="flex min-h-0 flex-1 items-stretch">
      <div className="flex min-w-0 flex-1 flex-col">{view}</div>
      {/* 26.875rem = 430px (ui-ux §1); rem per convention C1. */}
      <div className="w-[26.875rem] shrink-0">{sidePanel}</div>
    </div>
  );
}
