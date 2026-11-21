/**
 * Pure helpers of the Prometheus History section (CS-32 slice 32-3).
 *
 * STUB (red): signatures are FROZEN, bodies are placeholders. Contract —
 * test `history.test.ts`; openspec/changes/cs-32-metrics/{design.md,ui-ux.md}.
 * Everything here is pure (no React, no timers, no network).
 */
import type { HistoryMetric, HistoryState, HistoryWindow, PromDiscoveryState } from "../bindings";
import type { PromHistory } from "../api";

/** Manual-refresh floor after a successful load (ui-ux §5). */
export const HISTORY_REFRESH_FLOOR_MS = 15_000;
export const HISTORY_WINDOWS: readonly HistoryWindow[] = ["15m", "1h", "6h", "24h"];
export const HISTORY_METRICS: readonly HistoryMetric[] = ["cpuUsage", "memoryWorkingSet", "cpuThrottling"];

/** Discovery-specific static hint for `forbidden` (G2-32-2 LOW-1). */
export const DISCOVERY_FORBIDDEN_HINT = "";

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

/** `15m` -> `15 min`, `1h` -> `1 h`, `6h` -> `6 h`, `24h` -> `24 h`. */
export function windowLabel(_w: HistoryWindow): string {
  return "";
}

/** `cpuUsage` -> `CPU`, `memoryWorkingSet` -> `Memory`, `cpuThrottling` -> `Throttling`. */
export function metricLabel(_m: HistoryMetric): string {
  return "";
}

export function chartScale(
  _series: readonly HistorySeriesData[],
  _range: { start: number; end: number },
  _box: ChartBox,
  _metric: HistoryMetric,
): ChartScale {
  return { x: () => 0, y: () => 0, yMax: 0, yTicks: [] };
}

/** Contiguous runs of drawable points; a gap (null / non-finite value) breaks the run. */
export function seriesPath(_points: HistorySeriesData["points"], _scale: ChartScale): Segment[] {
  return [];
}

/** `"x,y x,y"` with at most 2 decimals, trailing zeros trimmed; `[]` -> `""`. */
export function polylinePoints(_segment: Segment): string {
  return "";
}

/** Last point with a finite value, else `null`. */
export function latestValue(_points: HistorySeriesData["points"]): number | null {
  return null;
}

/** Cores: `0.25` -> `250m`, `1.5` -> `1.5`; null / non-finite / negative -> `—`. */
export function formatCpu(_cores: number | null): string {
  return "";
}

/** Binary units, same as CS-17 `formatMemoryBytes`: `256Mi`, `1.5Gi`; invalid -> `—`. */
export function formatBytes(_bytes: number | null): string {
  return "";
}

/** Ratio 0..1 -> `12 %`; null / non-finite / negative -> `—`. */
export function formatRatio(_ratio: number | null): string {
  return "";
}

/** Dispatch on the metric: cpuUsage -> formatCpu, memoryWorkingSet -> formatBytes, cpuThrottling -> formatRatio. */
export function formatValue(_metric: HistoryMetric, _v: number | null): string {
  return "";
}

/** `null` while available; otherwise a static banner (hint is shown verbatim, never HTML). */
export function historyBanner(_state: HistoryState): HistoryBanner | null {
  return null;
}

/** Same as `historyBanner` for the discovery list, but `forbidden` -> `DISCOVERY_FORBIDDEN_HINT`. */
export function discoveryBanner(_state: PromDiscoveryState): HistoryBanner | null {
  return null;
}

/** `prometheus · rate[5m] · 1 h · step 15 s`; memory: `prometheus · working set · 1 h · step 15 s`. */
export function sourceLabel(_h: Pick<PromHistory, "metric" | "window" | "stepSecs" | "rateWindow">): string {
  return "";
}

/** Throttling only applies to a container with a positive finite CPU limit (millicores). */
export function throttleApplicable(_cpuLimitMillis: number | null): boolean {
  return true;
}

/** `[{resource:"cpu",value:"500m"}]` -> 500; `"1"` -> 1000; `"0.5"` -> 500; none / zero / unparseable -> null. */
export function cpuLimitMillis(_limits: ReadonlyArray<{ resource: string; value: string }>): number | null {
  return 0;
}
