/**
 * Pure helpers of the Prometheus History section (CS-32 slice 32-3).
 *
 * Contract — test `history.test.ts`; openspec/changes/cs-32-metrics/{design.md,ui-ux.md}.
 * Everything here is pure (no React, no timers, no network).
 */
import type { HistoryMetric, HistoryState, HistoryWindow, PromDiscoveryState } from "../bindings";
import type { PromHistory } from "../api";
import { formatMemoryBytes, NO_VALUE } from "./usage";

/** Manual-refresh floor after a successful load (ui-ux §5). */
export const HISTORY_REFRESH_FLOOR_MS = 15_000;
export const HISTORY_WINDOWS: readonly HistoryWindow[] = ["15m", "1h", "6h", "24h"];
export const HISTORY_METRICS: readonly HistoryMetric[] = ["cpuUsage", "memoryWorkingSet", "cpuThrottling"];

/** Discovery-specific static hint for `forbidden` (G2-32-2 LOW-1). */
export const DISCOVERY_FORBIDDEN_HINT =
  "Your account cannot list Services cluster-wide, so Prometheus cannot be discovered — enter namespace/service:port instead.";

export type HistorySeriesData = PromHistory["series"][number];

export type ChartBox = {
  width: number;
  height: number;
  padLeft: number;
  padRight: number;
  padTop: number;
  padBottom: number;
};

export type ChartScale = {
  /** unix seconds -> px, linear, clamped to the plot area. */
  x: (t: number) => number;
  /** value -> px, linear, 0 at the bottom, `yMax` at the top, clamped. */
  y: (v: number) => number;
  yMax: number;
  /** ascending, first 0, last `yMax`, 2..6 entries. */
  yTicks: number[];
};

export type Segment = ReadonlyArray<{ x: number; y: number }>;

export type HistoryBanner = { kind: "noData" | "error"; title: string; hint: string };

const WINDOW_LABELS: Record<HistoryWindow, string> = { "15m": "15 min", "1h": "1 h", "6h": "6 h", "24h": "24 h" };
const METRIC_LABELS: Record<HistoryMetric, string> = { cpuUsage: "CPU", memoryWorkingSet: "Memory", cpuThrottling: "Throttling" };

/** `15m` -> `15 min`, `1h` -> `1 h`, `6h` -> `6 h`, `24h` -> `24 h`. */
export function historyWindowLabel(w: HistoryWindow): string {
  return WINDOW_LABELS[w] ?? String(w);
}

/** `cpuUsage` -> `CPU`, `memoryWorkingSet` -> `Memory`, `cpuThrottling` -> `Throttling`. */
export function metricLabel(m: HistoryMetric): string {
  return METRIC_LABELS[m] ?? String(m);
}

function isDrawable(v: number | null): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return n < 0 ? 0 : n > 1 ? 1 : n;
}

/** Smallest "nice" step (1, 2, 2.5, 5 x 10^k) that is >= `raw`. */
function niceStep(raw: number): number {
  const exp = Math.floor(Math.log10(raw));
  const base = 10 ** exp;
  for (const m of [1, 2, 2.5, 5, 10]) {
    if (m * base >= raw * (1 - 1e-12)) return m * base;
  }
  return 10 * base;
}

export function chartScale(
  series: readonly HistorySeriesData[],
  range: { start: number; end: number },
  box: ChartBox,
  metric: HistoryMetric,
): ChartScale {
  let max = 0;
  for (const s of series) for (const p of s.points) if (isDrawable(p.v) && p.v > max) max = p.v;

  let yMax: number;
  let yTicks: number[];
  if (metric === "cpuThrottling" && max <= 1) {
    yMax = 1;
    yTicks = [0, 0.25, 0.5, 0.75, 1];
  } else {
    const target = max > 0 ? max : 1;
    const step = niceStep(target / 4);
    let n = Math.max(1, Math.ceil(target / step));
    while (n * step < target) n += 1;
    yMax = n * step;
    yTicks = [];
    for (let i = 0; i < n; i++) yTicks.push(i * step);
    yTicks.push(yMax);
  }

  const plotW = box.width - box.padLeft - box.padRight;
  const plotH = box.height - box.padTop - box.padBottom;
  const span = range.end - range.start > 0 ? range.end - range.start : 1;
  const bottom = box.height - box.padBottom;

  return {
    x: (t) => box.padLeft + clamp01((t - range.start) / span) * plotW,
    y: (v) => bottom - clamp01(v / yMax) * plotH,
    yMax,
    yTicks,
  };
}

/** Contiguous runs of drawable points; a gap (null / non-finite value) breaks the run. */
export function seriesPath(points: HistorySeriesData["points"], scale: ChartScale): Segment[] {
  const segments: Array<Array<{ x: number; y: number }>> = [];
  let current: Array<{ x: number; y: number }> | null = null;
  for (const p of points) {
    const v = p.v;
    const t = p.t;
    if (!isDrawable(v) || t === null || !Number.isFinite(t)) {
      current = null;
      continue;
    }
    if (current === null) {
      current = [];
      segments.push(current);
    }
    current.push({ x: scale.x(t), y: scale.y(v) });
  }
  return segments;
}

function coord(n: number): string {
  return String(+n.toFixed(2));
}

/** `"x,y x,y"` with at most 2 decimals, trailing zeros trimmed; `[]` -> `""`. */
export function polylinePoints(segment: Segment): string {
  return segment.map((p) => `${coord(p.x)},${coord(p.y)}`).join(" ");
}

/** Last point with a finite value, else `null`. */
export function latestValue(points: HistorySeriesData["points"]): number | null {
  for (let i = points.length - 1; i >= 0; i--) {
    const v = points[i].v;
    if (isDrawable(v)) return v;
  }
  return null;
}

function trimZeros(s: string): string {
  return s.includes(".") ? s.replace(/0+$/, "").replace(/\.$/, "") : s;
}

function validNumber(n: number | null): n is number {
  return n !== null && Number.isFinite(n) && n >= 0;
}

/** Cores: `0.25` -> `250m`, `1.5` -> `1.5`; null / non-finite / negative -> `—`. */
export function formatCpu(cores: number | null): string {
  if (!validNumber(cores)) return NO_VALUE;
  if (cores < 1) return `${Math.round(cores * 1000)}m`;
  return trimZeros(cores.toFixed(2));
}

/** Binary units, same as CS-17 `formatMemoryBytes`: `256Mi`, `1.5Gi`; invalid -> `—`. */
export function formatBytes(bytes: number | null): string {
  return formatMemoryBytes(bytes);
}

/** Ratio 0..1 -> `12 %`; null / non-finite / negative -> `—`. */
export function formatRatio(ratio: number | null): string {
  if (!validNumber(ratio)) return NO_VALUE;
  return `${Math.round(ratio * 100)} %`;
}

/** Dispatch on the metric: cpuUsage -> formatCpu, memoryWorkingSet -> formatBytes, cpuThrottling -> formatRatio. */
export function formatValue(metric: HistoryMetric, v: number | null): string {
  if (metric === "cpuUsage") return formatCpu(v);
  if (metric === "memoryWorkingSet") return formatBytes(v);
  return formatRatio(v);
}

const REASON_TITLES: Record<string, string> = {
  forbidden: "No permission to reach Prometheus",
  serviceNotFound: "Prometheus service not found",
  noEndpoints: "Prometheus has no ready endpoints",
  queryRejected: "Prometheus rejected the query",
  noData: "No data for this pod in the window",
  timeout: "Prometheus request timed out",
  tooLarge: "Prometheus response too large",
  invalidResponse: "Invalid Prometheus response",
  error: "Prometheus request failed",
};
const GENERIC_TITLE = "History unavailable";

function bannerFor(state: HistoryState | PromDiscoveryState, hintOverride?: (reason: string) => string | null): HistoryBanner | null {
  if (state.state === "available") return null;
  const reason: string = state.reason;
  return {
    kind: reason === "noData" ? "noData" : "error",
    title: REASON_TITLES[reason] ?? GENERIC_TITLE,
    hint: hintOverride?.(reason) ?? state.hint,
  };
}

/** `null` while available; otherwise a static banner (hint is shown verbatim, never HTML). */
export function historyBanner(state: HistoryState): HistoryBanner | null {
  return bannerFor(state);
}

/** Same as `historyBanner` for the discovery list, but `forbidden` -> `DISCOVERY_FORBIDDEN_HINT`. */
export function discoveryBanner(state: PromDiscoveryState): HistoryBanner | null {
  return bannerFor(state, (reason) => (reason === "forbidden" ? DISCOVERY_FORBIDDEN_HINT : null));
}

/** `prometheus · rate[5m] · 1 h · step 15 s`; memory: `prometheus · working set · 1 h · step 15 s`. */
export function sourceLabel(h: Pick<PromHistory, "metric" | "window" | "stepSecs" | "rateWindow">): string {
  const what = h.rateWindow !== null && h.rateWindow !== undefined ? `rate[${h.rateWindow}]` : "working set";
  return `prometheus · ${what} · ${historyWindowLabel(h.window)} · step ${h.stepSecs} s`;
}

/** Throttling only applies to a container with a positive finite CPU limit (millicores). */
export function throttleApplicable(cpuLimitMillis: number | null): boolean {
  return cpuLimitMillis !== null && Number.isFinite(cpuLimitMillis) && cpuLimitMillis > 0;
}

/** `[{resource:"cpu",value:"500m"}]` -> 500; `"1"` -> 1000; `"0.5"` -> 500; none / zero / unparseable -> null. */
export function cpuLimitMillis(limits: ReadonlyArray<{ resource: string; value: string }>): number | null {
  const entry = limits.find((l) => l.resource === "cpu");
  if (!entry) return null;
  const m = /^(\d+(?:\.\d+)?|\.\d+)(m?)$/.exec(entry.value.trim());
  if (!m) return null;
  const n = Number(m[1]);
  const millis = m[2] === "m" ? n : n * 1000;
  return Number.isFinite(millis) && millis > 0 ? Math.round(millis) : null;
}
