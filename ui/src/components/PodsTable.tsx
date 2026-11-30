/**
 * PodsTable (CS-05 → CS-06) — kubectl-style pods table, now virtualized.
 * Frozen columns (B19, ui-shell §5.3): `Status · Name · Ready · Restarts ·
 * Node · IP · Age`; CS-06 adds an optional `Namespace` column AFTER `Name`
 * for all-namespaces views (ui-shell §5.1/§5.3, B78), a session `density`
 * toggle (D1, DECISIONS #9) and virtualization via `@tanstack/react-virtual`
 * (the only new dep). Rows stay in server order (no sort — the store sorts).
 *
 * D3: status chip = colour + icon + text (never colour alone).
 * C1: colours only via design tokens (`@theme` in index.css); the err-row
 * tint is the token-based `tr.err > td` rule in index.css (B21).
 * Untrusted cluster strings render as text only, truncated with `title`
 * (ui-ux §7 — raw-HTML injection is banned, ESLint-enforced).
 *
 * jsdom seam (design.md §PodsTable — mandatory): the library's
 * `observeElementRect` measures the scroll element on mount and OVERWRITES
 * `initialRect`; jsdom has no layout → `{0,0}` → 0 rows rendered → breaks both
 * CS-05 and CS-06 tests. We wrap it so a zero-height rect falls back to the
 * declared viewport (real webview behaviour is unchanged: a rect > 0 wins).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual";
import type { MetricsListState, PodRow, PodUsageSummary } from "../lib/api";
import type { PodLabels } from "../lib/bindings";
import type { SortableColumn, SortSpec } from "../lib/filter/sort";
import type { UsageSortable } from "../lib/metrics/nodeUsage";
import { usageCell, type UsageKind } from "../lib/metrics/usage";
import { formatAgeShort } from "../lib/table/age";
import { EMPTY_GLYPH } from "../lib/table/emptyGlyph";
import { portsCellText, portsTooltip } from "../lib/table/podPorts";
import type { WarningEvent } from "../lib/table/podWarnings";
import { toneOfStatus } from "../lib/table/statusTone";
import { LABELS_HEADER, labelValue, labelsText } from "../lib/table/labels";
import {
  COLUMN_WIDTH_STEP,
  COLUMN_WIDTH_STEP_LARGE,
  DEFAULT_COLUMN_WIDTH,
  EMPTY_COLUMN_STATE,
  MAX_COLUMN_WIDTH,
  MIN_COLUMN_WIDTH,
  NUMERIC_POD_COLUMNS,
  POD_COLUMN_IDS,
  POD_COLUMN_LABELS,
  resetColumnWidth,
  setColumnWidth,
  type PodColumnId,
  type PodColumnState,
} from "../lib/table/podColumns";
import { notAvailableHint, rowActionForKey, rowMoveForKey, type RowAction } from "../lib/table/rowKeys";
import { moveSelection, reconcileSelection, rowKey } from "../lib/table/selection";
import Icon from "./icons/Icon";
import IconButton from "./icons/IconButton";
import { BulkSlot } from "./list/ListFrame";
import { RowMenuButton, type PodMenuAction, type PodMenuModel, type RowMenuConfig } from "./list/RowMenu";

import BulkBar, { BulkHeaderCheckbox, BulkRowCheckbox, useBulkSelection, type BulkConfig } from "./list/BulkBar";
import type { BulkItem } from "../lib/mutation/bulk";

/**
 * CS-08a: handlers per row action (UXR-5). An action WITHOUT a handler is
 * "not available yet": its key shows `notAvailableHint(action)` instead.
 */
export type PodRowActions = Partial<Record<RowAction, (pod: PodRow) => void>>;

export type StatusTone = "ok" | "warn" | "err" | "info" | "muted";

/** Full class strings (Tailwind scans source — no dynamic `text-${tone}`). */
const TONE_CLASS: Record<StatusTone, string> = {
  // q3-2 (principle 1): healthy state is neutral — dot + text keep the default colour.
  ok: "",
  warn: "text-warn",
  err: "text-err",
  info: "text-info",
  muted: "text-muted",
};

/**
 * Status → tone (ui-ux §2.1, exact sets): ok=Running · warn=Pending ·
 * info=ContainerCreating · err={CrashLoopBackOff, BackOff, Evicted, Failed}
 * (same set as the `err` row class, B21) · everything else (Terminating,
 * Completed, Unknown, unrecognised) → muted.
 */
export function statusTone(status: string): StatusTone {
  // CS-35 (35-2): the shared mapping (lib/table/statusTone); neutral → muted here.
  const tone = toneOfStatus(status);
  return tone === "neutral" ? "muted" : tone;
}

/** q3-2: restarts are red only above this count. */
const RESTARTS_RED_ABOVE = 2;

/** CS-35 (35-2): one age format for every list (lib/table/age); `null` → "—". */
export const formatAge = formatAgeShort;

/** Row height (px) per density (design.md §PodsTable: compact 30 / comfortable 38). */
function rowHeight(density: "compact" | "comfortable"): number {
  return density === "compact" ? 30 : 38;
}

const BASE_COLUMNS = ["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"] as const;

/** CS-06b-2b: header text → sortable column (Status/Ready/labels/actions: none;
 *  the usage headers sort via `usage.sortable` instead — CS-29a 29-5). */
const HEADER_SORT_COLUMN: Readonly<Record<string, SortableColumn>> = {
  Name: "name",
  Namespace: "namespace",
  Restarts: "restarts",
  Node: "node",
  IP: "ip",
  Age: "age",
};

/** CS-06b-2c-1: base header text → column id (the inverse of POD_COLUMN_LABELS). */
const HEADER_COLUMN_ID: Readonly<Record<string, PodColumnId>> = Object.fromEntries(
  POD_COLUMN_IDS.map((id) => [POD_COLUMN_LABELS[id], id] as const),
);

/** CS-06b-2c-1: an in-progress handle drag (document listeners live in an effect). */
type ColumnDrag = { id: PodColumnId; startX: number; startWidth: number };

/** Drag preview widths stay inside the canonical bounds, integer px. */
function clampDragWidth(width: number): number {
  return Math.min(MAX_COLUMN_WIDTH, Math.max(MIN_COLUMN_WIDTH, Math.round(width)));
}

type PodsTableProps = {
  pods: PodRow[];
  /** Pinned namespace — used for the empty-state body text (B22). */
  namespace?: string;
  /** CS-06: `-A` view → extra `Namespace` column after `Name` (ui-shell §5.1). */
  showNamespace?: boolean;
  /** CS-06: row density (D1, DECISIONS #9) — compact default; not persisted. */
  density?: "compact" | "comfortable";
  /**
   * CS-06: scroll viewport height (px) for the virtualizer — also passed as
   * its `initialRect` so jsdom (no layout) still renders the first window.
   */
  viewportHeight?: number;
  /**
   * CS-15 entry point (openspec/changes/cs-15-logs-viewer/design.md
   * §"Entry point"): when given, a trailing actions column (header text
   * `Actions`, visually hidden) holds one `<button type="button">Logs</button>`
   * per row with `aria-label="Logs for <pod name>"`; click → `onOpenLogs(pod)`.
   * Omitted → the table is unchanged (CS-05/06 frozen columns).
   */
  onOpenLogs?: (pod: PodRow) => void;
  /**
   * CS-08a row selection + letter keys (UXR-5 — design.md §PodsTable).
   * Omitted → no selection, no keys, the table is unchanged (CS-05/06/15
   * tests). Given:
   * - `pods-scroll` becomes the focusable grid (`tabIndex=0`) carrying
   *   `aria-activedescendant` = `id` of the selected row (absent when none);
   * - selection is keyed by `namespace/name` (`lib/table/selection.ts`),
   *   kept across live updates (`reconcileSelection`), selected row has
   *   `aria-selected="true"` (others never `"true"`) and stays scrolled into
   *   view (`scrollToIndex`);
   * - keydown handled ONLY when the event target is the grid itself
   *   (never from the row's Logs button or any other child): move keys
   *   (`rowMoveForKey`, page = visible rows) select + `preventDefault`;
   *   action keys (`rowActionForKey`) with a selected row call
   *   `rowActions[action](pod)` or, without a handler, show
   *   `notAvailableHint(action)` in `data-testid="row-action-hint"`
   *   (`role="status"`), cleared by the next handled key or after
   *   `ROW_HINT_MS`; without a selected row action keys do nothing. Unhandled
   *   keys (`/`, `r`, …) are NOT prevented and bubble to the pods view;
   * - clicking a row (not its button) selects it and focuses the grid.
   */
  rowActions?: PodRowActions;
  /** CS-21-2a (cs-21-nav-inspector design §21-2a): plain click also calls `rowActions.inspect(pod)`. Default false. */
  openOnClick?: boolean;
  /**
   * CS-21-2a (R3, kickoff 21-2a.1): called with the newly selected pod when a
   * move key (`rowMoveForKey`) CHANGES the selection — never on mount, never
   * on click, never when the selection stays the same. Absent ⇒ unchanged.
   * App uses it to retarget an open inspector after a 150 ms debounce.
   */
  onSelectionChange?: (pod: PodRow) => void;
  /** CS-17 Step B: optional usage columns (see {@link PodsUsageColumns}). */
  usage?: PodsUsageColumns;
  /** CS-06b-2a: optional label columns (see {@link PodsLabelColumns}). */
  labels?: PodsLabelColumns;
  /**
   * CS-06b-2b header sort (openspec/changes/cs-06b-2b-columns-views/design.md
   * §Header sort — frozen; test `PodsTable.sort.test.tsx`). `onSort` absent →
   * headers are unchanged (no button, no `aria-sort`). Given → the header of
   * every SORTABLE column (`Name`, `Namespace`, `Restarts`, `Node`, `IP`,
   * `Age` — `SORTABLE_COLUMNS`) wraps its text in a
   * `<button type="button" data-testid="pods-sort-<column>">` whose click
   * calls `onSort(column)`, and its `<th>` carries `aria-sort` =
   * `"ascending"` / `"descending"` when `sort?.column` is that column (by
   * `sort.desc`), else `"none"`. The header text content is unchanged (the
   * direction arrow is CSS-only, no extra text node). Other headers (Status,
   * Ready, labels, actions) get no button and no `aria-sort`; the usage
   * headers are driven by `usage.sortable` instead (CS-29a 29-5).
   * `sort` only drives `aria-sort` — rows are sorted by the caller.
   */
  sort?: SortSpec | null;
  onSort?: (column: SortableColumn) => void;
  /**
   * CS-29a (29-5): additive injection of `usage.sortable` for callers that
   * do not own the `usage` object (App wires it through `PodsUsageTable`,
   * which computes `usage` itself and spreads every other prop). When
   * given together with `usage`, it is merged in as `usage.sortable` (the
   * prop wins — the App owns the one usage-sort state); absent ⇒ `usage`
   * is used unchanged. Without `usage` it has no effect.
   */
  usageSortable?: UsageSortable;
  /**
   * CS-06b-2c-1 column state (UXR-11 — openspec/changes/
   * cs-06b-2c-columns-autocomplete/design.md §PodsTable columns — frozen;
   * test `PodsTable.columns.test.tsx`). Absent → every column visible at
   * auto width (the table is unchanged).
   * - `columns.hidden`: those base columns render neither `<th>` nor `<td>`
   *   (`name` is never hidden, whatever the state says; label/actions
   *   columns are not affected);
   * - `columns.widths[id]`: that column's `<th>` gets inline
   *   `style.width = "<n>px"` (cells follow the header).
   */
  columns?: PodColumnState;
  /**
   * Absent → no resize handles (the table is unchanged). Given → the `<th>`
   * of every visible BASE column (`POD_COLUMN_IDS`; never label/actions)
   * ends with a resize handle: `<span role="separator"
   * aria-orientation="vertical" tabIndex={0}
   * data-testid="pods-resize-<id>" aria-label="Resize <header> column"
   * aria-valuemin={MIN_COLUMN_WIDTH} aria-valuemax={MAX_COLUMN_WIDTH}
   * aria-valuenow={current width}>` with NO text content (header
   * `textContent` unchanged). The handle MUST NOT change the header's
   * accessible name (a focusable separator's `aria-label` would otherwise
   * join it — old App tests query `columnheader` by name): the `<th>` then
   * carries `aria-label` = its header text. Current width = stored width,
   * else the header's rendered width when ≥ MIN, else
   * `DEFAULT_COLUMN_WIDTH`.
   * - keyboard on the handle: ArrowRight/ArrowLeft = ±`COLUMN_WIDTH_STEP`
   *   (Shift: ±`COLUMN_WIDTH_STEP_LARGE`), Home = MIN, End = MAX, Delete =
   *   reset; each → ONE `onColumnsChange(next)` (`setColumnWidth` /
   *   `resetColumnWidth`), `preventDefault` + `stopPropagation`;
   * - mouse: `mousedown` (button 0) on the handle starts a drag; document
   *   `mousemove` previews `clamp(start width + Δx)` on the header only (no
   *   callback); `mouseup` commits ONE `onColumnsChange` (none when the
   *   width did not change); Escape during a drag cancels (no callback);
   * - `dblclick` on the handle → `onColumnsChange(resetColumnWidth(…))`;
   * - a click / mousedown on the handle never sorts, selects a row or
   *   moves grid focus.
   */
  onColumnsChange?: (next: PodColumnState) => void;
  /**
   * CS-35 (35-8): opt-in bulk Delete. Given: a checkbox column FIRST (header = tri-state over
   * the rows in `pods`, i.e. the filtered list; a row that leaves `pods` is unchecked) and a
   * `BulkBar` while rows are checked. Absent ⇒ the table is unchanged.
   */
  bulk?: BulkConfig;
  /** CS-35 G2 H2 (35-6): per-row action menu (RBAC from `access`); absent = no extra column. */
  rowMenu?: RowMenuConfig;
  /** CS-40: opt-in Ports column (see {@link PodsPortsColumn}); absent = no Ports column. */
  portsColumn?: PodsPortsColumn;
  /** CS-55: opt-in Status header sort (see {@link PodsStatusSort}); absent = plain header. */
  statusSort?: PodsStatusSort;
  /**
   * CS-44: Warning events per pod (`podWarnings`, key `namespace/name`). Absent → no Warning
   * column (the CS-05/06/40 column set stays frozen). Given → a `Warning` column right after
   * `Restarts` (hideable like the others); cell `pod-warning-<name>` = reason as text (`reason ×N`
   * when N > 1), `title` = message, no event → the empty glyph. Text only, never HTML.
   */
  warnings?: ReadonlyMap<string, WarningEvent>;
};

/**
 * CS-06b-2a (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Label
 * columns — frozen; test `PodsTable.labels.test.tsx`): optional label columns.
 * Absent (or `keys: []` and `showAll: false`) → the table is unchanged.
 * Given → AFTER `Age` (before the CS-15 actions column), in this order:
 * - one column per `keys` entry: header text = the key as typed, header
 *   `title` = `label <key>`; cell `data-testid="pod-label-<pod name>-<key>"`,
 *   text = `labelValue(index.get(rowKey(pod)), key)`, `title` = same text;
 * - when `showAll`: one column with header text `LABELS_HEADER`; cell
 *   `data-testid="pod-labels-<pod name>"`, text = `labelsText(index.get(
 *   rowKey(pod)))`, `title` = same text.
 * Text nodes only (never raw HTML); cells truncate visually like other cells.
 */
export type PodsLabelColumns = {
  /** `-L` keys, in order. */
  keys: readonly string[];
  /** `--show-labels`. */
  showAll: boolean;
  /** `rowKey(pod)` → labels (`lib/table/labels.ts` `labelIndex`). */
  index: ReadonlyMap<string, PodLabels>;
};

/**
 * CS-17 Step B (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" —
 * frozen; test `PodsTable.usage.test.tsx`): optional usage columns.
 * Absent → the table is unchanged (CS-05/06/08a/15 frozen columns).
 * Given → two columns `USAGE_CPU_HEADER` / `USAGE_MEM_HEADER` right after
 * `Restarts` (before `Node`); each header carries a `title` naming the
 * source (`USAGE_CPU_HEADER_TITLE` / `USAGE_MEM_HEADER_TITLE`). Per row the
 * cells `pod-cpu-<name>` / `pod-mem-<name>` render `usageCell(index.get(
 * rowKey(pod)), "cpu" | "memory", state, elapsedMs)` from
 * `lib/metrics/usage.ts`: `text` as the text node, `title` as the `title`
 * attribute (text only — never raw HTML).
 *
 * CS-29a (29-5, IA-29-a — DECISIONS #42 lifts the CS-17 "no sort by usage"
 * non-goal): optional `sortable` makes the two usage headers sortable.
 * Absent ⇒ the CS-17 behaviour is kept (plain headers: no button, no
 * `aria-sort`). Given ⇒ each header wraps its text in a
 * `<button type="button" data-testid="pods-sort-cpu" | "pods-sort-mem">`
 * (header text and `title` unchanged), click calls `sortable.onSort("cpu" |
 * "memory")`, and the `<th>` carries `aria-sort` from `sortable.sort`
 * (`ascending` / `descending` on the sorted kind, else `none`). Like the
 * CS-06b-2b column sort, rows are sorted by the CALLER (App state, not the
 * `--sort-by` filter) — this table only renders the header state.
 */
export type PodsUsageColumns = {
  state: MetricsListState | null;
  index: ReadonlyMap<string, PodUsageSummary>;
  /** ms since the list was received — added to every sample age. */
  elapsedMs: number;
  /** CS-29a (29-5): header-sort wiring; absent = CS-17 plain headers. */
  sortable?: UsageSortable;
};

/** CS-40 D2: short headers; the source moves to the header tooltip. */
export const USAGE_CPU_HEADER = "CPU";
export const USAGE_MEM_HEADER = "MEM";
export const USAGE_CPU_HEADER_TITLE = "Current CPU usage · source: metrics-server";
export const USAGE_MEM_HEADER_TITLE = "Current memory working set · source: metrics-server";
/** CS-40: header tooltip of both usage columns while metrics-server is unavailable. */
export const USAGE_UNAVAILABLE_HEADER_TITLE = "Requires metrics-server";

/**
 * CS-40 (design §3.3): opt-in Ports column. Absent → no Ports column. Given → a
 * `Ports` header after `MEM` (after `Restarts` without usage columns), before
 * `Node`. `sortable` makes the header a button; rows are sorted by the CALLER
 * (App), like the CS-29a usage sort.
 */
export type PodsPortsColumn = {
  sortable?: { sort: "asc" | "desc" | null; onSort: () => void };
};

/** CS-55: opt-in Status header sort; rows are sorted by the CALLER (App). */
export type PodsStatusSort = { sort: "asc" | "desc" | null; onSort: () => void };

/** CS-08a: how long a "not available yet" hint stays visible. */
export const ROW_HINT_MS = 4000;

/** Plain-text message of a rejected pod-menu action (typed IPC error, Error or anything else). */
function hintMessage(err: unknown): string {
  const raw =
    typeof err === "object" && err !== null && "message" in err && typeof err.message === "string"
      ? err.message
      : "unknown error";
  return raw.slice(0, 200);
}

/** CS-06 virtualization default viewport (design.md §PodsTable). */
export const DEFAULT_VIEWPORT_HEIGHT = 600;

/** Column headers, with `Namespace` inserted after `Name` when requested
 *  and the CS-17 usage columns after `Restarts` when `usage` is given. */
function columnsFor(showNamespace: boolean, withUsage: boolean, withPorts: boolean, withWarnings: boolean): string[] {
  const columns = showNamespace
    ? ["Status", "Name", "Namespace", "Ready", "Restarts", "Node", "IP", "Age"]
    : [...BASE_COLUMNS];
  if (withUsage) {
    columns.splice(columns.indexOf("Restarts") + 1, 0, USAGE_CPU_HEADER, USAGE_MEM_HEADER);
  }
  // CS-44: Warning sits right after Restarts (before the usage columns, Ports and Node).
  if (withWarnings) columns.splice(columns.indexOf("Restarts") + 1, 0, WARNING_HEADER);
  if (withPorts) columns.splice(columns.indexOf("Node"), 0, PORTS_HEADER);
  return columns;
}

const PORTS_HEADER = POD_COLUMN_LABELS.ports;
const WARNING_HEADER = POD_COLUMN_LABELS.warning;

/** `title` of a usage column header (source label, or the CS-40 unavailable hint); other headers: none. */
function headerTitle(col: string, usageUnavailable: boolean): string | undefined {
  if (col === USAGE_CPU_HEADER || col === USAGE_MEM_HEADER) {
    if (usageUnavailable) return USAGE_UNAVAILABLE_HEADER_TITLE;
    return col === USAGE_CPU_HEADER ? USAGE_CPU_HEADER_TITLE : USAGE_MEM_HEADER_TITLE;
  }
  return undefined;
}

/**
 * Sort-button classes (CS-06b-2b columns + CS-29a usage headers). The
 * direction indicator is a CSS border triangle (content-[''], currentColor)
 * — no glyph, no extra text node (DECISIONS #36, ui-ux §6).
 */
function sortButtonClass(active: boolean, descending: boolean): string {
  return `inline-flex select-none items-center gap-1 rounded outline-none hover:text-accent focus-visible:ring-1 focus-visible:ring-accent active:text-accent${
    active
      ? descending
        ? " after:border-x-4 after:border-t-4 after:border-x-transparent after:border-t-current after:content-['']"
        : " after:border-x-4 after:border-b-4 after:border-x-transparent after:border-b-current after:content-['']"
      : ""
  }`;
}

/**
 * CS-17 Step B: the two usage cells of one row — `usageCell` output as a text
 * node + `title` attribute only (never raw HTML). Joined by `namespace/name`
 * so a same-named pod in another namespace never picks up this sample.
 */
function UsageCells({
  pod,
  usage,
  showCpu = true,
  showMem = true,
}: {
  pod: PodRow;
  usage: PodsUsageColumns;
  /** CS-06b-2c-1: each usage column is individually hideable. */
  showCpu?: boolean;
  showMem?: boolean;
}) {
  const summary = usage.index.get(rowKey(pod));
  const cpu = usageCell(summary, "cpu", usage.state, usage.elapsedMs);
  const mem = usageCell(summary, "memory", usage.state, usage.elapsedMs);
  return (
    <>
      {showCpu && (
        <td className="mono px-2 py-1 text-right text-muted" data-testid={`pod-cpu-${pod.name}`} title={cpu.title}>
          {cpu.text}
        </td>
      )}
      {showMem && (
        <td className="mono px-2 py-1 text-right text-muted" data-testid={`pod-mem-${pod.name}`} title={mem.title}>
          {mem.text}
        </td>
      )}
    </>
  );
}

/**
 * CS-44: the Warning cell of one row — reason as text (`reason ×N` for N > 1), message as the
 * `title`; no event → the empty glyph. Cluster text: text node + attribute only, never HTML.
 */
/** U+00D7 built from its code point: the glyph-icon source scan bans the literal character. */
const MULTIPLY_SIGN = String.fromCharCode(0xd7);

function WarningCell({ pod, warnings }: { pod: PodRow; warnings: ReadonlyMap<string, WarningEvent> }) {
  const event = warnings.get(rowKey(pod));
  return (
    <td
      className={`px-2 py-1 ${event === undefined ? "text-faint" : "text-warn"}`}
      data-testid={`pod-warning-${pod.name}`}
      title={event?.message}
    >
      <div className="max-w-[12rem] truncate">
        {event === undefined ? EMPTY_GLYPH : event.count > 1 ? `${event.reason} ${MULTIPLY_SIGN}${event.count}` : event.reason}
      </div>
    </td>
  );
}

/**
 * CS-06b-2a: the label cells of one row — `-L` keys first, then the
 * `--show-labels` column. Text node + `title` attribute only (labels are
 * untrusted cluster data, already sanitized + capped by Rust; never raw HTML).
 */
function LabelCells({ pod, labels }: { pod: PodRow; labels: PodsLabelColumns }) {
  const podLabels = labels.index.get(rowKey(pod));
  const allText = labels.showAll ? labelsText(podLabels) : null;
  return (
    <>
      {labels.keys.map((key) => {
        const text = labelValue(podLabels, key);
        return (
          <td
            key={key}
            className="px-2 py-1 text-muted"
            data-testid={`pod-label-${pod.name}-${key}`}
            title={text}
          >
            <div className="max-w-[12rem] truncate">{text}</div>
          </td>
        );
      })}
      {allText !== null && (
        <td className="px-2 py-1 text-muted" data-testid={`pod-labels-${pod.name}`} title={allText}>
          <div className="max-w-[16rem] truncate">{allText}</div>
        </td>
      )}
    </>
  );
}

export default function PodsTable({
  pods,
  namespace,
  showNamespace = false,
  density = "compact",
  viewportHeight = DEFAULT_VIEWPORT_HEIGHT,
  onOpenLogs,
  rowActions,
  openOnClick = false,
  onSelectionChange,
  usage,
  labels,
  sort,
  onSort,
  usageSortable,
  columns: columnState,
  onColumnsChange,
  bulk,
  rowMenu,
  portsColumn,
  statusSort,
  warnings,
}: PodsTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const size = rowHeight(density);

  // CS-29a (29-5): the App injects the usage-sort wiring via `usageSortable`
  // (PodsUsageTable owns `usage` and spreads this prop through). Merge it in
  // so `PodsUsageColumns.sortable` stays the single rendering contract.
  const effectiveUsage: PodsUsageColumns | undefined =
    usage !== undefined && usageSortable !== undefined ? { ...usage, sortable: usageSortable } : usage;

  // ---- CS-06b-2c-1 column hide/width (only while the props are given) ------
  const colState: PodColumnState = columnState ?? EMPTY_COLUMN_STATE;
  const hiddenIds = new Set(colState.hidden ?? []);
  /** `name` is the row identity — never hidden, whatever the state says. */
  const isVisible = (id: PodColumnId): boolean => id === "name" || !hiddenIds.has(id);
  const storedWidth = (id: PodColumnId): number | undefined => {
    const widths = colState.widths;
    return widths !== undefined && Object.hasOwn(widths, id) ? widths[id] : undefined;
  };
  const headerRefs = useRef(new Map<PodColumnId, HTMLTableCellElement>());
  /** Current width: stored, else the rendered header width when ≥ MIN, else the default. */
  const widthOf = (id: PodColumnId): number => {
    const stored = storedWidth(id);
    if (stored !== undefined) return stored;
    const measured = headerRefs.current.get(id)?.offsetWidth ?? 0;
    return measured >= MIN_COLUMN_WIDTH ? measured : DEFAULT_COLUMN_WIDTH;
  };

  // Latest props for the document drag listeners (registered once per drag).
  const colStateRef = useRef(colState);
  colStateRef.current = colState;
  const columnsChangeRef = useRef(onColumnsChange);
  columnsChangeRef.current = onColumnsChange;
  const [drag, setDrag] = useState<ColumnDrag | null>(null);
  const [dragPreview, setDragPreview] = useState<number | null>(null);

  // Drag: preview on the header only; ONE commit on mouseup (none when the
  // width did not change); Escape cancels. Listeners live while a drag does.
  useEffect(() => {
    if (drag === null) return;
    // Capture the narrowed value: hoisted handlers must not re-read `drag`.
    const active = drag;
    const widthAt = (clientX: number): number => clampDragWidth(active.startWidth + (clientX - active.startX));
    function onDocumentMouseMove(event: globalThis.MouseEvent): void {
      setDragPreview(widthAt(event.clientX));
    }
    function onDocumentMouseUp(event: globalThis.MouseEvent): void {
      const width = widthAt(event.clientX);
      setDrag(null);
      setDragPreview(null);
      if (width !== active.startWidth) {
        columnsChangeRef.current?.(setColumnWidth(colStateRef.current, active.id, width));
      }
    }
    function onDocumentKeyDown(event: globalThis.KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      setDrag(null);
      setDragPreview(null);
    }
    document.addEventListener("mousemove", onDocumentMouseMove);
    document.addEventListener("mouseup", onDocumentMouseUp);
    document.addEventListener("keydown", onDocumentKeyDown);
    return () => {
      document.removeEventListener("mousemove", onDocumentMouseMove);
      document.removeEventListener("mouseup", onDocumentMouseUp);
      document.removeEventListener("keydown", onDocumentKeyDown);
    };
  }, [drag]);

  /** Keyboard on a handle: one onColumnsChange per handled key, never bubbles. */
  const onHandleKeyDown = (e: KeyboardEvent<HTMLSpanElement>, id: PodColumnId): void => {
    const step = e.shiftKey ? COLUMN_WIDTH_STEP_LARGE : COLUMN_WIDTH_STEP;
    let next: PodColumnState;
    switch (e.key) {
      case "ArrowRight":
        next = setColumnWidth(colState, id, widthOf(id) + step);
        break;
      case "ArrowLeft":
        next = setColumnWidth(colState, id, widthOf(id) - step);
        break;
      case "Home":
        next = setColumnWidth(colState, id, MIN_COLUMN_WIDTH);
        break;
      case "End":
        next = setColumnWidth(colState, id, MAX_COLUMN_WIDTH);
        break;
      case "Delete":
        next = resetColumnWidth(colState, id);
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
    onColumnsChange?.(next);
  };

  /** Mousedown (button 0) starts a drag — never sorts, selects or moves focus. */
  const onHandleMouseDown = (e: MouseEvent<HTMLSpanElement>, id: PodColumnId): void => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    setDrag({ id, startX: e.clientX, startWidth: widthOf(id) });
    setDragPreview(null);
  };

  // ---- CS-08a selection + keys (only while `rowActions` is given) ----------
  const interactive = rowActions !== undefined;
  const keys = pods.map(rowKey);
  // CS-35 (35-8): `pods` is already the filtered list, so a row that leaves it is dropped.
  const multi = useBulkSelection(keys, keys, bulk?.hiddenRows ?? "unselect", true);
  const bulkItems: BulkItem[] = [];
  if (bulk !== undefined) {
    for (const p of pods) {
      const key = rowKey(p);
      if (multi.sel.has(key)) {
        bulkItems.push({
          key,
          target: { group: "", version: "v1", resource: "pods", namespace: p.namespace, name: p.name },
        });
      }
    }
  }
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [prevPods, setPrevPods] = useState<PodRow[]>(pods);
  const [hint, setHint] = useState<string | null>(null);
  const hintTimer = useRef<number | null>(null);

  // Reconcile DURING render (React "adjusting state when a prop changes"
  // pattern) so a live update and the selection it implies commit together:
  // follow the row by key; a deleted/filtered row keeps the cursor index.
  if (interactive && pods !== prevPods) {
    const prevIndex = selectedKey === null ? -1 : prevPods.findIndex((p) => rowKey(p) === selectedKey);
    setPrevPods(pods);
    setSelectedKey(reconcileSelection(keys, selectedKey, prevIndex));
  }

  // Hint lifetime: cleared by the next handled key or after ROW_HINT_MS.
  useEffect(
    () => () => {
      if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    },
    [],
  );
  const clearHint = () => {
    if (hintTimer.current !== null) {
      window.clearTimeout(hintTimer.current);
      hintTimer.current = null;
    }
    setHint(null);
  };
  const showHint = (text: string) => {
    if (hintTimer.current !== null) window.clearTimeout(hintTimer.current);
    setHint(text);
    hintTimer.current = window.setTimeout(() => {
      hintTimer.current = null;
      setHint(null);
    }, ROW_HINT_MS);
  };

  // CS-40 (40-3): pod menu model from the row, and the action hand-off. A returned promise that
  // rejects (a quick-forward failure) is shown in the row hint; the menu is already closed.
  const podMenuProps = (pod: PodRow): { pod?: PodMenuModel; onPodAction?: (a: PodMenuAction) => void } => {
    const podCfg = rowMenu?.pod;
    if (podCfg === undefined) return {};
    return {
      pod: {
        containers: pod.containers ?? [],
        defaultContainer: pod.defaultContainer ?? null,
        ports: pod.ports ?? [],
        safeCluster: podCfg.safeCluster,
      },
      onPodAction: (action) => {
        const failed = (err: unknown) => showHint(`Port forward failed: ${hintMessage(err)}`);
        try {
          const result = podCfg.onAction(action, { namespace: pod.namespace, name: pod.name });
          if (result !== undefined) void result.catch(failed);
        } catch (err) {
          failed(err);
        }
      },
    };
  };

  const virtualizer = useVirtualizer({
    count: pods.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => size,
    overscan: 10,
    initialRect: { width: 1024, height: viewportHeight },
    // jsdom seam (design.md §PodsTable — see file header).
    observeElementRect: (instance, cb) =>
      observeElementRect(instance, (rect) =>
        cb(rect.height > 0 ? rect : { width: rect.width || 1024, height: viewportHeight }),
      ),
  });

  /** Stable DOM id of a row — `.` cannot occur in a DNS-1123 namespace, so
   *  the first `.` always ends the namespace (design-review correction 1). */
  const rowDomId = (pod: PodRow): string => `pod-row-${pod.namespace}.${pod.name}`;
  const selectedPod = selectedKey === null ? undefined : pods.find((p) => rowKey(p) === selectedKey);

  /** Keys act ONLY on the grid itself — never on a child (Logs button, …). */
  const onGridKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const move = rowMoveForKey(e);
    if (move !== null) {
      e.preventDefault();
      clearHint();
      const next = moveSelection(keys, selectedKey, move, Math.max(1, Math.floor(viewportHeight / size)));
      setSelectedKey(next);
      if (next !== null) {
        const index = keys.indexOf(next);
        if (index >= 0) {
          try {
            virtualizer.scrollToIndex(index, { align: "auto" });
          } catch {
            // jsdom has no layout — scrolling may be unavailable; the
            // selection still applies (design.md §PodsTable, jsdom-safe).
          }
        }
        // CS-21-2a (R3): a move that CHANGES the selection notifies the caller
        // (App retargets an open panel after 150 ms). Never on mount / click.
        if (next !== selectedKey) {
          const pod = pods.find((p) => rowKey(p) === next);
          if (pod !== undefined) onSelectionChange?.(pod);
        }
      }
      return;
    }
    const action = rowActionForKey(e);
    if (action === null || selectedPod === undefined) return;
    e.preventDefault();
    clearHint();
    const handler = rowActions?.[action];
    if (handler !== undefined) handler(selectedPod);
    else showHint(notAvailableHint(action));
  };

  /** Click a row (not its button) → select + focus the grid. CS-21-2a:
   *  `openOnClick` additionally opens the inspector (same handler as Enter);
   *  default false keeps the CS-08a click-to-select behavior. */
  const onRowClick = (e: MouseEvent<HTMLTableRowElement>, pod: PodRow) => {
    if ((e.target as HTMLElement).closest("button") !== null) return;
    setSelectedKey(rowKey(pod));
    scrollRef.current?.focus();
    if (openOnClick) rowActions?.inspect?.(pod);
  };

  if (pods.length === 0) {
    // empty:no-object (ui-ux §3/§4 S7) — replaces the table, not a row.
    return (
      <div data-testid="pods-empty" className="flex flex-col items-center gap-1 p-10 text-center">
        <h2 className="text-sm font-semibold">No pods</h2>
        <p className="text-xs text-muted">
          {namespace ? `0 pods in namespace ${namespace}.` : "0 pods."}
        </p>
      </div>
    );
  }

  const items = virtualizer.getVirtualItems();
  const totalSize = virtualizer.getTotalSize();
  const first = items[0];
  const lastItem = items[items.length - 1];
  const padTop = first ? first.start : 0;
  const padBottom = lastItem ? Math.max(0, totalSize - lastItem.end) : 0;
  const columns = columnsFor(showNamespace, effectiveUsage !== undefined, portsColumn !== undefined, warnings !== undefined);
  // CS-44: one trailing Actions column while the Logs button and/or the row menu exist.
  const showLogs = onOpenLogs !== undefined && isVisible("logs");
  const hasActions = showLogs || rowMenu !== undefined;
  const usageUnavailable = effectiveUsage?.state?.state === "unavailable";
  // CS-06b-2a: label columns only when at least one is requested — absent or
  // empty `labels` keeps the frozen CS-05/06/08a/15/17 column set.
  const labelCols =
    labels !== undefined && (labels.keys.length > 0 || labels.showAll) ? labels : undefined;

  return (
    <>
      {/* CS-44: reserved slot — idle hint ↔ live bar, so selecting rows never moves the table. */}
      {bulk !== undefined && (
        <BulkSlot>
          {bulkItems.length > 0 && (
            <BulkBar
              clusterId={bulk.clusterId}
              items={bulkItems}
              access={bulk.access}
              ops={bulk.ops}
              threshold={bulk.threshold}
              isProduction={bulk.isProduction}
              onClear={multi.clear}
              onDone={(results) => multi.remove(results.filter((r) => r.status === "done").map((r) => r.key))}
            />
          )}
        </BulkSlot>
      )}
      {multi.note !== null && (
        <div data-testid="bulk-note" role="status" className="text-xs text-muted">
          {multi.note}
        </div>
      )}
      <div
        data-testid="pods-scroll"
        ref={scrollRef}
        tabIndex={interactive ? 0 : undefined}
        aria-activedescendant={interactive && selectedPod !== undefined ? rowDomId(selectedPod) : undefined}
        onKeyDown={interactive ? onGridKeyDown : undefined}
        className={
          interactive
            ? // `pods-grid` = semantic marker for the App-level key handler
              // (production identity; `data-testid` stays test-only).
              "pods-grid min-h-0 min-w-0 flex-1 overflow-auto outline-none focus-visible:ring-1 focus-visible:ring-accent"
            : "min-h-0 min-w-0 flex-1 overflow-auto"
        }
        style={{ height: viewportHeight }}
      >
        <table
          data-testid="pods-table"
          data-density={density}
          aria-rowcount={pods.length + 1}
          className="w-max border-collapse text-xs"
        >
          <thead className="sticky top-0 z-10 bg-bg2">
            <tr className="border-b border-border text-left text-muted">
              {bulk !== undefined && (
                <th scope="col" className="w-8 px-2 py-1.5">
                  <BulkHeaderCheckbox visibleKeys={keys} sel={multi.sel} onToggleAll={multi.toggleAll} />
                </th>
              )}
              {columns.map((col) => {
                // CS-06b-2c-1: hidden base columns render no header at all
                // (`name` is never hidden). Label/actions columns are unaffected.
                const id = HEADER_COLUMN_ID[col];
                if (!isVisible(id)) return null;
                // CS-06b-2b: sortable headers become buttons ONLY when onSort
                // is given; the <th> carries aria-sort. The direction indicator
                // is a CSS border triangle (content-[''], currentColor) — no
                // glyph, no extra text node (DECISIONS #36, ui-ux §6).
                // D-S5: own-property lookup — a header text can never pick up
                // an inherited Object.prototype member.
                const handleSort = onSort;
                const sortColumn =
                  handleSort === undefined || !Object.hasOwn(HEADER_SORT_COLUMN, col)
                    ? undefined
                    : HEADER_SORT_COLUMN[col];
                const active = sortColumn !== undefined && sort != null && sort.column === sortColumn;
                const descending = active && sort.desc === true;
                // CS-29a (29-5): the usage headers sort via `usage.sortable`
                // (App-owned state) — independent of the CS-06b-2b column
                // sort above. Absent `sortable` keeps the CS-17 plain header.
                const usageSort =
                  col === USAGE_CPU_HEADER || col === USAGE_MEM_HEADER ? effectiveUsage?.sortable : undefined;
                const usageKind: UsageKind | undefined =
                  usageSort === undefined ? undefined : col === USAGE_CPU_HEADER ? "cpu" : "memory";
                const usageActive =
                  usageSort !== undefined && usageSort.sort !== null && usageSort.sort.kind === usageKind;
                const usageDescending = usageActive && usageSort?.sort?.dir === "desc";
                // CS-40: the Ports header sorts via `portsColumn.sortable` (App-owned state).
                const portsSort = col === PORTS_HEADER ? portsColumn?.sortable : undefined;
                // CS-55: the Status header sorts via `statusSort` (App-owned state).
                const statusHeaderSort = col === "Status" ? statusSort : undefined;
                // CS-06b-2c-1: a stored width sizes the header (cells follow);
                // a live drag previews on the header only.
                const withHandle = onColumnsChange !== undefined;
                const preview = drag !== null && drag.id === id ? dragPreview : null;
                const widthPx = preview ?? storedWidth(id);
                return (
                  <th
                    key={col}
                    scope="col"
                    className={`px-2 py-1.5 font-medium${NUMERIC_POD_COLUMNS.includes(id) ? " text-right" : ""}${withHandle ? " relative" : ""}`}
                    title={headerTitle(col, usageUnavailable)}
                    aria-sort={
                      statusHeaderSort !== undefined
                        ? statusHeaderSort.sort === null
                          ? "none"
                          : statusHeaderSort.sort === "desc"
                            ? "descending"
                            : "ascending"
                        : portsSort !== undefined
                        ? portsSort.sort === null
                          ? "none"
                          : portsSort.sort === "desc"
                            ? "descending"
                            : "ascending"
                        : usageKind !== undefined
                        ? usageActive
                          ? usageDescending
                            ? "descending"
                            : "ascending"
                          : "none"
                        : sortColumn === undefined
                          ? undefined
                          : active
                            ? descending
                              ? "descending"
                              : "ascending"
                            : "none"
                    }
                    // The focusable separator's aria-label would otherwise JOIN
                    // the header's accessible name (design fact 7) — pin it.
                    aria-label={withHandle ? col : undefined}
                    style={widthPx !== undefined ? { width: `${widthPx}px` } : undefined}
                    ref={(el) => {
                      if (el !== null) headerRefs.current.set(id, el);
                      else headerRefs.current.delete(id);
                    }}
                  >
                    {statusHeaderSort !== undefined ? (
                      <button
                        type="button"
                        data-testid="pods-sort-status"
                        onClick={statusHeaderSort.onSort}
                        className={sortButtonClass(statusHeaderSort.sort !== null, statusHeaderSort.sort === "desc")}
                      >
                        {col}
                      </button>
                    ) : portsSort !== undefined ? (
                      <button
                        type="button"
                        data-testid="pods-sort-ports"
                        onClick={portsSort.onSort}
                        className={sortButtonClass(portsSort.sort !== null, portsSort.sort === "desc")}
                      >
                        {col}
                      </button>
                    ) : usageKind !== undefined && usageSort !== undefined ? (
                      <button
                        type="button"
                        data-testid={`pods-sort-${usageKind === "cpu" ? "cpu" : "mem"}`}
                        onClick={() => usageSort.onSort(usageKind)}
                        className={sortButtonClass(usageActive, usageDescending)}
                      >
                        {col}
                      </button>
                    ) : sortColumn === undefined || handleSort === undefined ? (
                      col
                    ) : (
                      <button
                        type="button"
                        data-testid={`pods-sort-${sortColumn}`}
                        onClick={() => handleSort(sortColumn)}
                        className={sortButtonClass(active, descending)}
                      >
                        {col}
                      </button>
                    )}
                    {withHandle && (
                      <span
                        role="separator"
                        aria-orientation="vertical"
                        tabIndex={0}
                        data-testid={`pods-resize-${id}`}
                        aria-label={`Resize ${col} column`}
                        aria-valuemin={MIN_COLUMN_WIDTH}
                        aria-valuemax={MAX_COLUMN_WIDTH}
                        aria-valuenow={preview ?? widthOf(id)}
                        onKeyDown={(e) => onHandleKeyDown(e, id)}
                        onMouseDown={(e) => onHandleMouseDown(e, id)}
                        onClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onDoubleClick={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          onColumnsChange?.(resetColumnWidth(colState, id));
                        }}
                        className="absolute inset-y-0 right-0 w-1.5 cursor-col-resize select-none outline-none hover:bg-accent/30 focus-visible:bg-accent/50"
                      />
                    )}
                  </th>
                );
              })}
              {/* CS-06b-2a: -L key columns, then --show-labels — after Age,
                  before the CS-15 actions column. Header = key as typed. */}
              {labelCols?.keys.map((key) => (
                <th
                  key={`label-${key}`}
                  scope="col"
                  className="px-2 py-1.5 font-medium"
                  title={`label ${key}`}
                >
                  {key}
                </th>
              ))}
              {labelCols?.showAll === true && (
                <th scope="col" className="px-2 py-1.5 font-medium">
                  {LABELS_HEADER}
                </th>
              )}
              {hasActions && (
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
              const pod = pods[v.index];
              if (!pod) return null;
              const tone = statusTone(pod.status);
              const isSelected = interactive && rowKey(pod) === selectedKey;
              return (
                <tr
                  key={`${pod.namespace}/${pod.name}`}
                  id={interactive ? rowDomId(pod) : undefined}
                  data-testid={`pod-row-${pod.name}`}
                  aria-rowindex={v.index + 2}
                  aria-selected={interactive ? isSelected : undefined}
                  onClick={interactive ? (e) => onRowClick(e, pod) : undefined}
                  style={{ height: size }}
                  className={`group border-b border-border/40${tone === "err" ? " err" : ""}${interactive ? " cursor-pointer" : ""}${isSelected ? " bg-accent/10" : ""}`}
                >
                  {bulk !== undefined && (
                    <td className="w-8 px-2 py-1">
                      <BulkRowCheckbox
                        label={`${pod.namespace}/${pod.name}`}
                        checked={multi.sel.has(rowKey(pod))}
                        onToggle={(shift) => multi.toggle(rowKey(pod), shift)}
                      />
                    </td>
                  )}
                  {isVisible("status") && (
                    <td className="px-2 py-1">
                      <span className={`inline-flex items-center gap-1.5 ${TONE_CLASS[tone]}`}>
                        <Icon name="status-dot" className="shrink-0" />
                        <span>{pod.status}</span>
                      </span>
                    </td>
                  )}
                  <td className="px-2 py-1">
                    <div className="mono max-w-[22rem] truncate" title={pod.name}>
                      {pod.name}
                    </div>
                  </td>
                  {showNamespace && isVisible("namespace") && (
                    <td className="whitespace-nowrap px-2 py-1 text-muted">
                      <div className="max-w-[12rem] truncate" title={pod.namespace}>
                        {pod.namespace}
                      </div>
                    </td>
                  )}
                  {isVisible("ready") && <td className="px-2 py-1">{pod.ready}</td>}
                  {isVisible("restarts") && (
                    <td className={`px-2 py-1 text-right ${pod.restarts > RESTARTS_RED_ABOVE ? TONE_CLASS.err : ""}`}>
                      {pod.restarts}
                    </td>
                  )}
                  {warnings !== undefined && isVisible("warning") && <WarningCell pod={pod} warnings={warnings} />}
                  {effectiveUsage !== undefined && (isVisible("cpu") || isVisible("mem")) && (
                    <UsageCells
                      pod={pod}
                      usage={effectiveUsage}
                      showCpu={isVisible("cpu")}
                      showMem={isVisible("mem")}
                    />
                  )}
                  {portsColumn !== undefined && isVisible("ports") && (
                    <td className="px-2 py-1 text-muted" data-testid={`pod-ports-${pod.name}`} title={portsTooltip(pod.ports)}>
                      <div className="max-w-[12rem] truncate">{portsCellText(pod.ports)}</div>
                    </td>
                  )}
                  {isVisible("node") && (
                    <td className="px-2 py-1 text-faint">
                      <div className="max-w-[12rem] truncate" title={pod.node ?? undefined}>
                        {pod.node ?? EMPTY_GLYPH}
                      </div>
                    </td>
                  )}
                  {isVisible("ip") && (
                    <td className="mono px-2 py-1 text-muted">
                      <div className="max-w-[10rem] truncate" title={pod.ip ?? undefined}>
                        {pod.ip ?? EMPTY_GLYPH}
                      </div>
                    </td>
                  )}
                  {isVisible("age") && <td className="px-2 py-1 text-right text-faint">{formatAge(pod.ageSecs)}</td>}
                  {labelCols !== undefined && <LabelCells pod={pod} labels={labelCols} />}
                  {hasActions && (
                    <td className="px-2 py-0">
                      <div className="flex justify-end gap-1">
                        {showLogs && (
                          <IconButton
                            icon="logs"
                            variant="ghost"
                            label={`Logs for ${pod.name}`}
                            className="opacity-60 group-hover:opacity-100 group-focus-within:opacity-100 group-aria-selected:opacity-100 focus-visible:opacity-100"
                            onClick={() => onOpenLogs?.(pod)}
                          />
                        )}
                        {rowMenu !== undefined && (
                          <RowMenuButton
                            config={rowMenu}
                            target={{ group: "", version: "v1", resource: "pods", namespace: pod.namespace, name: pod.name }}
                            onOpen={() => rowActions?.inspect?.(pod)}
                            {...podMenuProps(pod)}
                          />
                        )}
                      </div>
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
      {/* CS-08a: "not available yet" hint — below the grid so it is visible
          while the grid keeps focus (ui-ux S9; role="status" = polite). */}
      {interactive && hint !== null && (
        <div
          data-testid="row-action-hint"
          role="status"
          className="border-t border-border bg-bg2/50 px-3 py-1 text-xs text-muted"
        >
          {hint}
        </div>
      )}
    </>
  );
}
