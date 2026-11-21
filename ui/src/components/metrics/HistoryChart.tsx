/**
 * HistoryChart (CS-32 slice 32-3) — hand-drawn SVG line chart (Q2, no library).
 *
 * STUB (red): props FROZEN, body placeholder. Contract — test
 * `HistoryChart.test.tsx`:
 * - root `<figure data-testid="history-chart-figure">` holding one
 *   `<svg data-testid="history-chart" role="img" aria-label={label}>` with a
 *   `<title>` equal to `label` (+ optional `<desc>`), and a legend
 *   `<ul data-testid="history-legend">` of real text (one `<li
 *   data-testid="history-legend-<i>">` per series, text = container name).
 * - series keyed by INDEX; per series a `<g data-testid="history-series-<i>">`
 *   holding one `<polyline>` per contiguous run of >= 2 drawable points and a
 *   `<circle>` for an isolated point; a gap never draws a line across it;
 *   a series with zero points renders (empty group + legend) without error.
 * - duplicate container names both render (no React key warning).
 * - container names / numbers are React text, never HTML.
 * - colours via CSS variables / `currentColor` only (no hex / rgb / hsl).
 * - y tick labels use `formatValue(metric, tick)`.
 */
import type { HistoryMetric } from "../../lib/bindings";
import type { HistorySeriesData } from "../../lib/metrics/history";

export type HistoryChartProps = {
  series: readonly HistorySeriesData[];
  /** unix seconds */
  start: number;
  end: number;
  metric: HistoryMetric;
  /** accessible name, e.g. `CPU usage of pod-x, 1 hour, 2 containers` */
  label: string;
  width?: number;
  height?: number;
};

export default function HistoryChart(_props: HistoryChartProps) {
  return null;
}
