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
import { useRef } from "react";
import { observeElementRect, useVirtualizer } from "@tanstack/react-virtual";
import type { PodRow } from "../lib/api";
import type { RowAction } from "../lib/table/rowKeys";

/**
 * CS-08a: handlers per row action (UXR-5). An action WITHOUT a handler is
 * "not available yet": its key shows `notAvailableHint(action)` instead.
 */
export type PodRowActions = Partial<Record<RowAction, (pod: PodRow) => void>>;

export type StatusTone = "ok" | "warn" | "err" | "info" | "muted";

/** Full class strings (Tailwind scans source — no dynamic `text-${tone}`). */
const TONE_CLASS: Record<StatusTone, string> = {
  ok: "text-ok",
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
  switch (status) {
    case "Running":
      return "ok";
    case "Pending":
      return "warn";
    case "ContainerCreating":
      return "info";
    case "CrashLoopBackOff":
    case "BackOff":
    case "Evicted":
    case "Failed":
      return "err";
    default:
      return "muted";
  }
}

/** kubectl-style age: 42s · 14m · 4h · 3d (`null` → "—", ui-ux §4 S6). */
export function formatAge(ageSecs: number | null | undefined): string {
  if (ageSecs == null) return "—";
  if (ageSecs < 60) return `${ageSecs}s`;
  if (ageSecs < 3_600) return `${Math.floor(ageSecs / 60)}m`;
  if (ageSecs < 86_400) return `${Math.floor(ageSecs / 3_600)}h`;
  return `${Math.floor(ageSecs / 86_400)}d`;
}

/** Row height (px) per density (design.md §PodsTable: compact 30 / comfortable 38). */
function rowHeight(density: "compact" | "comfortable"): number {
  return density === "compact" ? 30 : 38;
}

const BASE_COLUMNS = ["Status", "Name", "Ready", "Restarts", "Node", "IP", "Age"] as const;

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
   * CS-08a row selection + letter keys (UXR-5 — design.md §PodsTable;
   * STUB in [red], implementer fills it). Omitted → no selection, no keys,
   * the table is unchanged (CS-05/06/15 tests). Given:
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
};

/** CS-08a: how long a "not available yet" hint stays visible. */
export const ROW_HINT_MS = 4000;

/** CS-06 virtualization default viewport (design.md §PodsTable). */
export const DEFAULT_VIEWPORT_HEIGHT = 600;

/** Column headers, with `Namespace` inserted after `Name` when requested. */
function columnsFor(showNamespace: boolean): string[] {
  return showNamespace
    ? ["Status", "Name", "Namespace", "Ready", "Restarts", "Node", "IP", "Age"]
    : [...BASE_COLUMNS];
}

export default function PodsTable({
  pods,
  namespace,
  showNamespace = false,
  density = "compact",
  viewportHeight = DEFAULT_VIEWPORT_HEIGHT,
  onOpenLogs,
}: PodsTableProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const size = rowHeight(density);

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
  const columns = columnsFor(showNamespace);

  return (
    <div
      data-testid="pods-scroll"
      ref={scrollRef}
      className="min-h-0 flex-1 overflow-auto"
      style={{ height: viewportHeight }}
    >
      <table
        data-testid="pods-table"
        data-density={density}
        aria-rowcount={pods.length + 1}
        className="w-full border-collapse text-xs"
      >
        <thead className="sticky top-0 z-10 bg-bg2">
          <tr className="border-b border-border text-left text-muted">
            {columns.map((col) => (
              <th key={col} scope="col" className="px-2 py-1.5 font-medium">
                {col}
              </th>
            ))}
            {onOpenLogs && (
              <th scope="col" className="px-2 py-1.5 font-medium">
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
            return (
              <tr
                key={`${pod.namespace}/${pod.name}`}
                data-testid={`pod-row-${pod.name}`}
                aria-rowindex={v.index + 2}
                style={{ height: size }}
                className={`border-b border-border/40 ${tone === "err" ? "err" : ""}`}
              >
                <td className="px-2 py-1">
                  <span className={`inline-flex items-center gap-1.5 ${TONE_CLASS[tone]}`}>
                    <span aria-hidden="true">⬤</span>
                    <span>{pod.status}</span>
                  </span>
                </td>
                <td className="px-2 py-1">
                  <div className="mono max-w-[22rem] truncate" title={pod.name}>
                    {pod.name}
                  </div>
                </td>
                {showNamespace && (
                  <td className="px-2 py-1 text-muted">
                    <div className="max-w-[12rem] truncate" title={pod.namespace}>
                      {pod.namespace}
                    </div>
                  </td>
                )}
                <td className="px-2 py-1">{pod.ready}</td>
                <td className={`px-2 py-1 ${pod.restarts > 0 ? TONE_CLASS.err : ""}`}>
                  {pod.restarts}
                </td>
                <td className="px-2 py-1 text-faint">
                  <div className="max-w-[12rem] truncate" title={pod.node ?? undefined}>
                    {pod.node ?? "—"}
                  </div>
                </td>
                <td className="mono px-2 py-1 text-muted">
                  <div className="max-w-[10rem] truncate" title={pod.ip ?? undefined}>
                    {pod.ip ?? "—"}
                  </div>
                </td>
                <td className="px-2 py-1 text-faint">{formatAge(pod.ageSecs)}</td>
                {onOpenLogs && (
                  <td className="px-2 py-1">
                    <button
                      type="button"
                      aria-label={`Logs for ${pod.name}`}
                      onClick={() => onOpenLogs(pod)}
                      className="rounded border border-border px-1.5 py-0.5 text-muted hover:border-border2 hover:text-fg"
                    >
                      Logs
                    </button>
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
}
