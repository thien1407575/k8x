/**
 * CS-47 — health of one list row from its Table cells only (design.md §7): no per-row fetch.
 * Deployment/StatefulSet `Ready x/y`, DaemonSet `Desired`/`Ready`, Job `Status`/`Completions`,
 * CronJob `Suspend`. Unknown or missing column / malformed cell → `null` (no chip). Pure, never throws.
 */
import { withWarnings, type WarningSummary, type WorkloadHealth, type WorkloadKind } from "./health";

type ColumnLike = string | { name: string };

function colName(c: ColumnLike): string {
  return typeof c === "string" ? c : c.name;
}

/** Cell of the column named `name` (case-insensitive), or null when the column or the cell is absent. */
function cellOf(columns: readonly ColumnLike[], cells: readonly (string | null)[], name: string): string | null {
  const want = name.toLowerCase();
  const i = columns.findIndex((c) => typeof colName(c) === "string" && colName(c).toLowerCase() === want);
  if (i < 0) return null;
  const v = cells[i];
  return typeof v === "string" ? v.trim() : null;
}

function fraction(s: string | null): [number, number] | null {
  const m = s === null ? null : /^(\d+)\/(\d+)$/.exec(s);
  return m === null ? null : [Number(m[1]), Number(m[2])];
}

function count(s: string | null): number | null {
  return s !== null && /^\d+$/.test(s) ? Number(s) : null;
}

function h(tone: WorkloadHealth["tone"], label: string): WorkloadHealth {
  return { tone, label, reasons: [] };
}

function ratio(ready: number, desired: number, zero: string): WorkloadHealth {
  if (desired === 0) return h("muted", zero);
  if (ready === 0) return h("err", "Unavailable");
  return ready < desired ? h("warn", "Degraded") : h("ok", "Healthy");
}

export function rowHealthOf(
  kind: WorkloadKind,
  columns: readonly ColumnLike[],
  cells: readonly (string | null)[],
  warnings?: WarningSummary | null,
): WorkloadHealth | null {
  let base: WorkloadHealth | null = null;
  switch (kind) {
    case "Deployment":
    case "StatefulSet": {
      const f = fraction(cellOf(columns, cells, "Ready"));
      base = f === null ? null : ratio(f[0], f[1], "Scaled to 0");
      break;
    }
    case "DaemonSet": {
      const desired = count(cellOf(columns, cells, "Desired"));
      const ready = count(cellOf(columns, cells, "Ready"));
      base = desired === null || ready === null ? null : ratio(ready, desired, "No nodes");
      break;
    }
    case "Job": {
      const status = cellOf(columns, cells, "Status");
      const f = fraction(cellOf(columns, cells, "Completions"));
      if (status === "Failed") base = h("err", "Failed");
      else if (status === "Complete") base = h("ok", "Complete");
      else if (status === "Suspended") base = h("muted", "Suspended");
      else if (status === "Running") base = h("info", "Running");
      else if (f !== null) base = f[1] > 0 && f[0] >= f[1] ? h("ok", "Complete") : h("muted", "Pending");
      break;
    }
    case "CronJob": {
      const suspend = cellOf(columns, cells, "Suspend");
      base = suspend === "True" ? h("muted", "Suspended") : suspend === "False" ? h("ok", "Active") : null;
      break;
    }
  }
  return base === null ? null : withWarnings(base, warnings);
}
