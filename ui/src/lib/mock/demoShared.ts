/**
 * CS-21-0 web-demo fixtures — shared helpers (design.md section 21-0).
 * Fake, deterministic data only: every timestamp derives from the fixed
 * `DEMO_ANCHOR` (never `Date.now()`), every IP is `10.0.x.x`, every host is
 * `example.com` / `.svc` / `.local`. No env, no `window`, no `@tauri-apps/*`.
 */
import type { TableColumn, TableRow_Serialize } from "../bindings";

/** One demo table: server-side printer columns + rows (wire shapes). */
export type DemoTable = { columns: TableColumn[]; rows: TableRow_Serialize[] };

/** A manifest document body (apiVersion/kind are added by `demoManifest`). */
export type DemoDoc = Record<string, unknown>;

/** Fixed "now" of the demo cluster — ages and event times derive from it. */
export const DEMO_ANCHOR = "2026-11-12T10:00:00Z";

/** RFC 3339 timestamp `secs` before the anchor (deterministic). */
export function isoAgo(secs: number): string {
  return new Date(Date.parse(DEMO_ANCHOR) - secs * 1000).toISOString();
}

/** kubectl-style age text ("41s", "14m", "3h", "12d"). */
export function ageText(secs: number): string {
  if (secs < 60) return `${secs}s`;
  if (secs < 3600) return `${Math.floor(secs / 60)}m`;
  if (secs < 86400) return `${Math.floor(secs / 3600)}h`;
  return `${Math.floor(secs / 86400)}d`;
}

/** Printer column (same shape as `discovery/fixtures.ts`, kept local). */
export function col(name: string, type = "string", priority = 0, format = ""): TableColumn {
  return { name, type, format, priority, description: `${name} column` };
}

/** One row; `createdAt` derives from the anchor so the demo never drifts. */
export function row(
  name: string,
  namespace: string | null,
  uid: string,
  cells: Array<string | null>,
  ageSecs: number,
): TableRow_Serialize {
  return { uid, name, namespace, resourceVersion: "1", createdAt: isoAgo(ageSecs), cells };
}

/** metadata block shared by every demo manifest. */
export function meta(r: TableRow_Serialize, extra: DemoDoc = {}): DemoDoc {
  return {
    name: r.name,
    ...(r.namespace !== null ? { namespace: r.namespace } : {}),
    uid: r.uid,
    creationTimestamp: r.createdAt,
    ...extra,
  };
}

/** Deterministic small hash of a name (event counts only — never ordering). */
export function nameHash(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h + s.charCodeAt(i)) % 997;
  return h;
}

/** Parse the ready fraction of a "3/3"-style cell (numerator). */
export function readyCount(cell: string | null): number {
  const n = Number.parseInt(cell ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}

/** Parse the desired total of a "1/2"-style cell (denominator). */
export function desiredCount(cell: string | null): number {
  const n = Number.parseInt((cell ?? "").split("/")[1] ?? "", 10);
  return Number.isFinite(n) ? n : 0;
}
