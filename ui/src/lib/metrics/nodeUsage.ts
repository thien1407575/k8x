/**
 * Node resource usage display helpers (CS-29a, slice 29-3 — pure, no React,
 * no Tauri). FROZEN STUB: signatures are final, bodies are placeholders that
 * the implementer replaces (tests `nodeUsage.test.ts`, written red by the
 * planner; contract = openspec/changes/cs-29-metrics/{design,ui-ux}.md and
 * the "Contract" notes in tasks.md).
 *
 * Rules (UXR-30 / DECISIONS #30): a missing number is `—`, never `0`;
 * `%` is of ALLOCATABLE (never capacity) and may exceed 100 (never clamped);
 * every number names its source (`metrics-server`) and sample age/window.
 */
import type { MetricsListState, NodeUsageList, NodeUsageSummary } from "../api";
import type { UsageCell, UsageKind } from "./usage";

export type UsageSortDir = "asc" | "desc";
/** The one active usage sort of a table (CPU or memory, one direction). */
export type UsageSort = { kind: UsageKind; dir: UsageSortDir };

/**
 * Optional header-sort wiring of the pods usage columns (29-5): given on
 * `PodsUsageColumns.sortable`, the CPU/MEM headers become buttons.
 */
export type UsageSortable = {
  /** Current sort (drives `aria-sort`); `null` = none. */
  sort: UsageSort | null;
  /** Header click; the caller owns the state and sorts the rows. */
  onSort: (kind: UsageKind) => void;
};

/**
 * Optional extra (usage) columns of the generic `ResourceTable` (29-4).
 * Absent => the CS-13a-2 table is unchanged.
 */
export type ResourceExtraColumns = {
  headers: readonly { id: string; label: string; title: string; sortable: boolean }[];
  cell: (row: { name: string; namespace: string | null }, columnId: string) => UsageCell;
  /** Raw sort value (millicores / bytes); `null` = missing (sorted last). */
  sortValue: (row: { name: string; namespace: string | null }, columnId: string) => number | null;
  /** Additive: the table opens sorted by this column (view.topNodes). */
  initialSort?: { id: string; dir: UsageSortDir };
  /** Additive: one-line banner above the table (list-level unavailable). */
  banner?: string | null;
};

/** `view.topNodes` / `view.topPods` open sorted by CPU, descending. */
export const TOP_BY_CPU: UsageSort = { kind: "memory", dir: "asc" }; // PLACEHOLDER (red)

/** Row key of a node in the usage index (= the node name). */
export function nodeUsageKey(name: string): string {
  void name;
  return ""; // PLACEHOLDER (red)
}

export function indexNodeUsage(list: NodeUsageList): ReadonlyMap<string, NodeUsageSummary> {
  void list;
  return new Map(); // PLACEHOLDER (red)
}

/**
 * Table cell `{ text, title }` of one node and kind. `state === null` =
 * not loaded yet (loading cell).
 */
export function nodeUsageCell(
  row: NodeUsageSummary | undefined,
  kind: UsageKind,
  state: MetricsListState | null,
  elapsedMs: number,
): UsageCell {
  void [row, kind, state, elapsedMs];
  return { text: "", title: "" }; // PLACEHOLDER (red)
}

/** Banner above the table when the WHOLE list is unavailable, else `null`. */
export function nodeUsageBanner(state: MetricsListState | null): string | null {
  void state;
  return ""; // PLACEHOLDER (red)
}

/** Raw sort value (millicores / working-set bytes); `null` when missing. */
export function usageSortValue(
  row: { usage: { cpuMillis: number | null; memoryBytes: number | null } } | undefined,
  kind: UsageKind,
): number | null {
  void [row, kind];
  return 0; // PLACEHOLDER (red)
}

/** Numeric comparator; `null` sorts LAST in both directions. */
export function compareUsage(a: number | null, b: number | null, dir: UsageSortDir): number {
  void [a, b, dir];
  return 0; // PLACEHOLDER (red)
}

/**
 * Header click on `kind`: none -> asc -> desc -> none on the same kind; a
 * click on the other kind starts ascending on it (CS-06b-2b behaviour).
 */
export function nextUsageSort(current: UsageSort | null, kind: UsageKind): UsageSort | null {
  void [current, kind];
  return null; // PLACEHOLDER (red)
}
