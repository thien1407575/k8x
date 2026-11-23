/**
 * Node resource usage display helpers (CS-29a, slice 29-3 — pure, no React,
 * no Tauri). Signatures frozen by the planner (tests `nodeUsage.test.ts`;
 * contract = openspec/changes/cs-29-metrics/{design,ui-ux}.md and the
 * "Contract" notes in tasks.md, incl. the Opus OQ rulings).
 *
 * Rules (UXR-30 / DECISIONS #30): a missing number is `—`, never `0`;
 * `%` is of ALLOCATABLE (never capacity) and may exceed 100 (never clamped);
 * every number names its source (`metrics-server`) and sample age/window.
 * Copy follows the single CS-17 `reasonLabel` table (OQ6 ruling) — the hint
 * text comes from Rust and is returned as plain text, never interpreted.
 */
import type { MetricsListState, NodeUsageList, NodeUsageSummary } from "../api";
import type { UsageCell, UsageKind } from "./usage";
import { NO_VALUE, formatCpuMillis, formatMemoryBytes, reasonLabel, sampleLabel } from "./usage";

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
export const TOP_BY_CPU: UsageSort = { kind: "cpu", dir: "desc" };

/** Row key of a node in the usage index (= the node name). */
export function nodeUsageKey(name: string): string {
  return name;
}

export function indexNodeUsage(list: NodeUsageList): ReadonlyMap<string, NodeUsageSummary> {
  const index = new Map<string, NodeUsageSummary>();
  for (const item of list.items) {
    index.set(nodeUsageKey(item.name), item);
  }
  return index;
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
  // Not loaded yet: the loading cell (ui-ux states matrix), never `0`.
  if (state === null) return { text: "…", title: "loading node usage — metrics not received yet" };
  // The list state wins over a row that happens to be present.
  if (state.state === "unavailable") {
    return { text: NO_VALUE, title: `${reasonLabel(state.reason)} — ${state.hint}` };
  }
  // Node absent from the list: shared CS-17 "no sample" copy (OQ6 ruling).
  if (!row) return { text: NO_VALUE, title: reasonLabel("noSample") };
  if (row.sample.state === "unavailable") {
    return { text: NO_VALUE, title: `${reasonLabel(row.sample.reason)} — ${row.sample.hint}` };
  }
  const usage = kind === "cpu" ? row.usage.cpuMillis : row.usage.memoryBytes;
  const pct = kind === "cpu" ? row.pctOfAllocatable.cpu : row.pctOfAllocatable.memory;
  const allocatable = kind === "cpu" ? row.allocatable.cpuMillis : row.allocatable.memoryBytes;
  const label = sampleLabel(row.sample, elapsedMs);
  // One quantity missing on an otherwise sampled node: `—`, never `0`;
  // the other kind is unaffected. Title keeps source + age (UXR-30 #1).
  if (usage === null) return { text: NO_VALUE, title: `missing ${kind} sample · ${label}` };
  const text = kind === "cpu" ? formatCpuMillis(usage) : formatMemoryBytes(usage);
  if (pct === null || allocatable === null) return { text, title: "allocatable unknown" };
  if (kind === "cpu") {
    return {
      text: `${text} · ${pct}%`,
      title: `${pct}% of allocatable (${formatCpuMillis(allocatable)}) · ${label}`,
    };
  }
  return {
    text: `${text} · ${pct}%`,
    title: `${pct}% of allocatable (${formatMemoryBytes(allocatable)}) working set · ${label}`,
  };
}

/** Banner above the table when the WHOLE list is unavailable, else `null`. */
export function nodeUsageBanner(state: MetricsListState | null): string | null {
  if (state === null || state.state !== "unavailable") return null;
  return `metrics unavailable: ${reasonLabel(state.reason)} — ${state.hint}`;
}

/** Raw sort value (millicores / working-set bytes); `null` when missing. */
export function usageSortValue(
  row: { usage: { cpuMillis: number | null; memoryBytes: number | null } } | undefined,
  kind: UsageKind,
): number | null {
  if (!row) return null;
  return kind === "cpu" ? row.usage.cpuMillis : row.usage.memoryBytes;
}

/** Numeric comparator; `null` sorts LAST in both directions. */
export function compareUsage(a: number | null, b: number | null, dir: UsageSortDir): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  const diff = a - b;
  if (diff === 0) return 0; // avoid -0 on ties in desc (Object.is equality)
  return dir === "asc" ? diff : -diff;
}

/**
 * Header click on `kind`: none -> asc -> desc -> none on the same kind; a
 * click on the other kind starts ascending on it (CS-06b-2b behaviour).
 */
export function nextUsageSort(current: UsageSort | null, kind: UsageKind): UsageSort | null {
  if (current === null || current.kind !== kind) return { kind, dir: "asc" };
  if (current.dir === "asc") return { kind, dir: "desc" };
  return null;
}
