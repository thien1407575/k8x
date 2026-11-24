/** CS-35 slice 35-9: pure helpers for kind extras (Warning column, Events sort, Node bars, Job/CronJob columns). */

export interface ExtrasColumn {
  name: string;
}

export interface ExtrasRow {
  name: string;
  namespace: string | null;
  cells: (string | null)[];
}

export const METRICS_UNAVAILABLE_REASON = "metrics-server not available";

const UNIT_SECS: Record<string, number> = { y: 365 * 86_400, d: 86_400, h: 3_600, m: 60, s: 1 };
const DURATION_RE = /^(\d+[ydhms])+$/;
const DURATION_PART_RE = /(\d+)([ydhms])/g;

/** Parse a kubectl-style age ("3m30s", "2d4h", "1y40d") into seconds; null when unparseable. */
export function parseKubeDuration(input: string | null | undefined): number | null {
  if (input == null || !DURATION_RE.test(input)) return null;
  let total = 0;
  for (const m of input.matchAll(DURATION_PART_RE)) {
    total += Number(m[1]) * UNIT_SECS[m[2]];
  }
  return total;
}

function columnIndex(columns: ExtrasColumn[], name: string): number {
  const want = name.toLowerCase();
  return columns.findIndex((c) => c.name.toLowerCase() === want);
}

export interface WarningInfo {
  count: number;
  reasons: string[];
}

const MAX_REASONS = 3;
const POD_PREFIX = "pod/";

/** Index Warning events of the last `windowSecs` per `namespace/pod`. Empty when columns are missing. */
export function warningIndex(
  columns: ExtrasColumn[],
  rows: ExtrasRow[],
  windowSecs = 3_600,
): Map<string, WarningInfo> {
  const out = new Map<string, WarningInfo>();
  const seenIdx = columnIndex(columns, "Last Seen");
  const typeIdx = columnIndex(columns, "Type");
  const reasonIdx = columnIndex(columns, "Reason");
  const objectIdx = columnIndex(columns, "Object");
  if (seenIdx < 0 || typeIdx < 0 || reasonIdx < 0 || objectIdx < 0) return out;

  const grouped = new Map<string, { age: number; reason: string }[]>();
  for (const row of rows) {
    if (row.cells[typeIdx] !== "Warning") continue;
    const object = row.cells[objectIdx];
    if (object == null || !object.startsWith(POD_PREFIX)) continue;
    const age = parseKubeDuration(row.cells[seenIdx]);
    if (age == null || age > windowSecs) continue;
    const key = `${row.namespace ?? ""}/${object.slice(POD_PREFIX.length)}`;
    const list = grouped.get(key) ?? [];
    list.push({ age, reason: row.cells[reasonIdx] ?? "" });
    grouped.set(key, list);
  }
  for (const [key, list] of grouped) {
    const sorted = [...list].sort((a, b) => a.age - b.age);
    const reasons: string[] = [];
    for (const e of sorted) {
      if (!reasons.includes(e.reason)) reasons.push(e.reason);
      if (reasons.length === MAX_REASONS) break;
    }
    out.set(key, { count: list.length, reasons });
  }
  return out;
}

export function warningFor(
  index: Map<string, WarningInfo>,
  namespace: string | null,
  name: string,
): WarningInfo | null {
  return index.get(`${namespace ?? ""}/${name}`) ?? null;
}

/** Events default order: most recent first, unknown ages last, stable. Input is not mutated. */
export function eventsDefaultSort<T extends ExtrasRow>(columns: ExtrasColumn[], rows: T[]): T[] {
  const seenIdx = columnIndex(columns, "Last Seen");
  if (seenIdx < 0) return rows;
  const keyed = rows.map((row, i) => ({ row, i, age: parseKubeDuration(row.cells[seenIdx]) }));
  keyed.sort((a, b) => {
    if (a.age == null && b.age == null) return a.i - b.i;
    if (a.age == null) return 1;
    if (b.age == null) return -1;
    return a.age - b.age || a.i - b.i;
  });
  return keyed.map((k) => k.row);
}

export type UsageBar =
  | { kind: "bar"; percent: number; label: string }
  | { kind: "na"; label: "N/A"; reason: string };

/** Node CPU/Memory usage bar; N/A (with reason) when either side is unavailable. */
export function usageBar(used: number | null, total: number | null): UsageBar {
  if (used == null || total == null || !Number.isFinite(used) || !Number.isFinite(total) || total <= 0) {
    return { kind: "na", label: "N/A", reason: METRICS_UNAVAILABLE_REASON };
  }
  const percent = Math.min(100, Math.max(0, Math.round((used / total) * 100)));
  return { kind: "bar", percent, label: `${percent}%` };
}

const DEFAULT_VISIBLE: Record<string, string[]> = {
  "batch/v1/jobs": ["Name", "Namespace", "Status", "Completions", "Duration", "Age"],
  "batch/v1/cronjobs": ["Name", "Namespace", "Schedule", "Suspend", "Active", "Last Schedule", "Age"],
};

/** Default visible column indices for Job/CronJob; null for other kinds (keep the table default). */
export function defaultColumnIndices(kind: string, columns: ExtrasColumn[]): number[] | null {
  const visible = DEFAULT_VISIBLE[kind];
  if (!visible) return null;
  const wanted = new Set(visible.map((n) => n.toLowerCase()));
  const out: number[] = [];
  columns.forEach((c, i) => {
    if (wanted.has(c.name.toLowerCase())) out.push(i);
  });
  return out;
}
