/**
 * Pod resource usage display helpers (CS-17 — pure, no React, no Tauri).
 *
 * Contract (openspec/changes/cs-17-pod-metrics/design.md §TypeScript —
 * frozen; tests `usage.test.ts`). UXR-30 / DECISIONS #30 rules:
 * - a missing number is `—` (or "no request" / "no limit"), **never `0`**;
 * - every usage number carries its source label (`metrics-server`) and the
 *   sample age/window; memory is the **working set**;
 * - `% of request` and `% of limit` are separate figures computed in Rust.
 *
 * Formatting:
 * - `formatCpuMillis(m)`: `null`/negative/NaN → `—`; `< 1000` → `"<ceil(m)>m"`;
 *   else cores rounded to 2 decimals, trailing zeros trimmed (`1500` → `"1.5"`,
 *   `12000` → `"12"`, `2050` → `"2.05"`).
 * - `formatMemoryBytes(b)`: `null`/negative/NaN → `—`; `< 1 MiB` →
 *   `"<ceil(b/1024)>Ki"`; `< 1 GiB` → Mi rounded to 1 decimal, trimmed
 *   (`"128Mi"`, `"1.5Mi"`); else Gi rounded to 2 decimals, trimmed (`"1.25Gi"`).
 * - `formatPercent(pct, reference, kind)`: `reference === null` →
 *   `"no request"` / `"no limit"`; `pct === null` → `—`; else `"<pct>%"`.
 * - `reasonLabel(reason)`: fixed copy per `UnavailableReason` (table below in
 *   design.md); any other string → `"metrics unavailable"`.
 * - `sampleLabel(sample, elapsedMs)`: available →
 *   `"metrics-server · <w>s window · <age> ago"` (window segment omitted when
 *   `windowSecs === null`; age = `ageSecs + floor(elapsedMs / 1000)` shown as
 *   `<s>s` below 60, `<m>m` below 3600, else `<h>h`); unavailable →
 *   `"metrics-server · unavailable"`.
 * - `usageCell(summary, kind, state, elapsedMs)`: table cell `{ text, title }`
 *   — see design.md §usageCell.
 * - `usageKey(namespace, name)` = `"<namespace>/<name>"` (same as CS-08a
 *   `rowKey`); `indexUsage(list)` maps every item by that key.
 *
 * Refresh (`RefreshGate`): request/response polling guard — at most one
 * request in flight, automatic refresh no faster than
 * `USAGE_REFRESH_FLOOR_MS` (a smaller floor passed to the constructor is
 * clamped up; a non-finite floor — NaN/±Infinity — falls back to the default),
 * manual refresh no faster than `MANUAL_REFRESH_MIN_MS`, and nothing after
 * `dispose()` (unmount / disconnect / window close).
 */
import { EMPTY_GLYPH } from "../table/emptyGlyph";
import type {
  MetricsListState,
  MetricsSample_Serialize as MetricsSample,
  PodUsageList_Serialize as PodUsageList,
  PodUsageSummary_Serialize as PodUsageSummary,
  UnavailableReason,
} from "../bindings";

/** Source label of every usage number (UXR-30 #1). */
export const USAGE_SOURCE_LABEL = "metrics-server";
/** Placeholder for a missing number — never `0` (UXR-30 #5). */
export const NO_VALUE = EMPTY_GLYPH;
/** metrics-server default resolution is 15 s — polling faster is useless load. */
export const USAGE_REFRESH_FLOOR_MS = 15_000;
/** Minimum gap between two manual refreshes (key repeat guard). */
export const MANUAL_REFRESH_MIN_MS = 1_000;

export type UsageKind = "cpu" | "memory";
export type ReferenceKind = "request" | "limit";
export type UsageCell = { text: string; title: string };

export function formatCpuMillis(millis: number | null): string {
  if (millis === null || !Number.isFinite(millis) || millis < 0) return NO_VALUE;
  if (millis < 1000) return `${Math.ceil(millis)}m`;
  return trimZeros((millis / 1000).toFixed(2));
}

export function formatMemoryBytes(bytes: number | null): string {
  if (bytes === null || !Number.isFinite(bytes) || bytes < 0) return NO_VALUE;
  const mi = 1024 * 1024;
  const gi = 1024 * mi;
  if (bytes < mi) return `${Math.ceil(bytes / 1024)}Ki`;
  if (bytes < gi) return `${trimZeros((bytes / mi).toFixed(1))}Mi`;
  return `${trimZeros((bytes / gi).toFixed(2))}Gi`;
}

export function formatPercent(pct: number | null, reference: number | null, kind: ReferenceKind): string {
  if (reference === null) return kind === "request" ? "no request" : "no limit";
  if (pct === null) return NO_VALUE;
  return `${pct}%`;
}

/** Fixed user-facing copy per reason (design.md table); additive-safe. */
const REASON_LABELS: Record<string, string> = {
  metricsApiUnavailable: "metrics-server not available",
  forbidden: "no permission for metrics.k8s.io",
  podTooNew: "pod too new — first sample pending",
  podNotRunning: "pod not running",
  noSample: "no sample for this pod",
  stale: "sample too old",
  timeout: "metrics request timed out",
  tooLarge: "metrics response too large",
  invalidResponse: "invalid metrics response",
  error: "metrics request failed",
};

export function reasonLabel(reason: UnavailableReason | string): string {
  // `Object.hasOwn` so a prototype key ("constructor", …) never resolves.
  const label = Object.hasOwn(REASON_LABELS, reason) ? REASON_LABELS[reason] : undefined;
  return label ?? "metrics unavailable";
}

export function sampleLabel(sample: MetricsSample, elapsedMs: number): string {
  if (sample.state !== "available") return `${USAGE_SOURCE_LABEL} · unavailable`;
  const age = sample.ageSecs + Math.floor(Math.max(0, elapsedMs) / 1000);
  const ageText = age < 60 ? `${age}s` : age < 3600 ? `${Math.floor(age / 60)}m` : `${Math.floor(age / 3600)}h`;
  const windowText = sample.windowSecs === null ? "" : `${sample.windowSecs}s window · `;
  return `${USAGE_SOURCE_LABEL} · ${windowText}${ageText} ago`;
}

export function usageKey(namespace: string, name: string): string {
  return `${namespace}/${name}`;
}

export function indexUsage(list: PodUsageList): Map<string, PodUsageSummary> {
  const index = new Map<string, PodUsageSummary>();
  for (const item of list.items) {
    index.set(usageKey(item.namespace, item.name), item);
  }
  return index;
}

export function usageCell(
  summary: PodUsageSummary | undefined,
  kind: UsageKind,
  state: MetricsListState | null,
  elapsedMs: number,
): UsageCell {
  if (state === null) return { text: NO_VALUE, title: "metrics not loaded" };
  if (state.state === "unavailable") {
    return { text: NO_VALUE, title: `${reasonLabel(state.reason)} — ${state.hint}` };
  }
  if (!summary) return { text: NO_VALUE, title: "no sample for this pod" };
  if (summary.sample.state === "unavailable") {
    return { text: NO_VALUE, title: `${reasonLabel(summary.sample.reason)} — ${summary.sample.hint}` };
  }
  const text =
    kind === "cpu" ? formatCpuMillis(summary.usage.cpuMillis) : formatMemoryBytes(summary.usage.memoryBytes);
  const label = sampleLabel(summary.sample, elapsedMs);
  const title = kind === "cpu" ? `${text} · ${label}` : `${text} working set · ${label}`;
  return { text, title };
}

export class RefreshGate {
  private readonly floorMs: number;
  private readonly now: () => number;
  private busy = false;
  private disposed = false;
  private lastStart: number | null = null;

  constructor(floorMs: number = USAGE_REFRESH_FLOOR_MS, now: () => number = Date.now) {
    // A smaller floor is clamped up — polling faster than metrics-server's
    // resolution is useless load (design.md). A non-finite floor would
    // silently disable throttling (NaN) or freeze it (Infinity), so it falls
    // back to the default (CS-H1 design §5).
    this.floorMs = Number.isFinite(floorMs) ? Math.max(floorMs, USAGE_REFRESH_FLOOR_MS) : USAGE_REFRESH_FLOOR_MS;
    this.now = now;
  }

  /** `true` = caller may send one request now (and must call `finish()` after). */
  tryStart(manual = false): boolean {
    if (this.disposed || this.busy) return false;
    const t = this.now();
    if (this.lastStart !== null) {
      // Gaps are measured from the previous START (not its finish). Manual
      // refresh bypasses the automatic floor but keeps the key-repeat guard.
      const minGap = manual ? MANUAL_REFRESH_MIN_MS : this.floorMs;
      if (t - this.lastStart < minGap) return false;
    }
    this.busy = true;
    this.lastStart = t;
    return true;
  }

  finish(): void {
    this.busy = false;
  }

  dispose(): void {
    this.disposed = true;
    this.busy = false;
  }

  get inFlight(): boolean {
    return this.busy;
  }
}

/** Drop trailing fractional zeros (and the dot): `"1.50"` → `"1.5"`, `"12.00"` → `"12"`. */
function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}
