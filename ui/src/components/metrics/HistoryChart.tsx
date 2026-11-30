/**
 * HistoryChart (CS-32 slice 32-3) — hand-drawn SVG line chart (Q2, no library).
 *
 * Contract — test `HistoryChart.test.tsx`:
 * - root `<figure data-testid="history-chart-figure">` holding one
 *   `<svg data-testid="history-chart" role="img" aria-label={label}>` with a
 *   `<title>` equal to `label`, and a legend `<ul data-testid="history-legend">`
 *   of real text (one `<li data-testid="history-legend-<i>">` per series,
 *   text = container name).
 * - series keyed by INDEX; per series a `<g data-testid="history-series-<i>">`
 *   holding one `<polyline>` per contiguous run of >= 2 drawable points and a
 *   `<circle>` for an isolated point; a gap never draws a line across it;
 *   a series with zero points renders (empty group + legend) without error.
 * - duplicate container names both render (no React key warning).
 * - container names / numbers are React text, never HTML.
 * - colours via CSS variables only (no hex / rgb / hsl).
 * - y tick labels use `formatValue(metric, tick)`.
 */
import type { HistoryMetric } from "../../lib/bindings";
import { EMPTY_GLYPH } from "../../lib/table/emptyGlyph";
import {
  chartScale,
  formatValue,
  polylinePoints,
  seriesPath,
  type ChartBox,
  type HistorySeriesData,
} from "../../lib/metrics/history";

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

/** Theme tokens only; colour is never the only identifier (dash pattern + legend text). */
const SERIES_COLORS = [
  "var(--color-accent)",
  "var(--color-warn)",
  "var(--color-ok)",
  "var(--color-ai)",
  "var(--color-info)",
  "var(--color-group-config)",
  "var(--color-group-custom)",
  "var(--color-group-cluster)",
];
const SERIES_DASHES = [undefined, "6 3", "2 3", "8 3 2 3", "1 3", "10 4", "4 2 1 2", "3 3"];

function seriesColor(i: number): string {
  return SERIES_COLORS[i % SERIES_COLORS.length];
}
function seriesDash(i: number): string | undefined {
  return SERIES_DASHES[i % SERIES_DASHES.length];
}

/** At most this many series are drawn (palette size); the rest are dropped. */
const MAX_SERIES = 8;

function clock(t: number): string {
  const d = new Date(t * 1000);
  if (Number.isNaN(d.getTime())) return EMPTY_GLYPH;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export default function HistoryChart({ series: allSeries, start, end, metric, label, width = 640, height = 180 }: HistoryChartProps) {
  const series = allSeries.slice(0, MAX_SERIES);
  const box: ChartBox = { width, height, padLeft: 56, padRight: 12, padTop: 8, padBottom: 22 };
  const scale = chartScale(series, { start, end }, box, metric);
  const plotRight = width - box.padRight;
  const bottom = height - box.padBottom;
  const timeTicks = Number.isFinite(start) && Number.isFinite(end) && end > start ? [start, (start + end) / 2, end] : [];

  return (
    <figure data-testid="history-chart-figure" className="m-0">
      <svg
        data-testid="history-chart"
        role="img"
        aria-label={label}
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full"
        preserveAspectRatio="xMidYMid meet"
      >
        <title>{label}</title>
        <g aria-hidden="true">
          {scale.yTicks.map((tick, i) => (
            <g key={i}>
              <line
                x1={box.padLeft}
                x2={plotRight}
                y1={scale.y(tick)}
                y2={scale.y(tick)}
                stroke="var(--color-border)"
                strokeWidth={1}
              />
              <text
                x={box.padLeft - 6}
                y={scale.y(tick)}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize={10}
                fill="var(--color-muted)"
              >
                {formatValue(metric, tick)}
              </text>
            </g>
          ))}
          {timeTicks.map((t, i) => (
            <text
              key={i}
              x={scale.x(t)}
              y={height - 6}
              textAnchor={i === 0 ? "start" : i === timeTicks.length - 1 ? "end" : "middle"}
              fontSize={10}
              fill="var(--color-muted)"
            >
              {clock(t)}
            </text>
          ))}
        </g>
        {series.map((s, i) => {
          const segments = seriesPath(s.points, scale);
          return (
            <g
              key={i}
              data-testid={`history-series-${i}`}
              fill="none"
              stroke={seriesColor(i)}
              strokeWidth={1.5}
              strokeLinejoin="round"
              strokeLinecap="round"
              strokeDasharray={seriesDash(i)}
            >
              {segments.map((seg, k) =>
                seg.length >= 2 ? (
                  <polyline key={k} points={polylinePoints(seg)} />
                ) : (
                  <circle key={k} cx={seg[0].x} cy={seg[0].y} r={2.5} fill={seriesColor(i)} stroke="none" />
                ),
              )}
            </g>
          );
        })}
        <line x1={box.padLeft} x2={plotRight} y1={bottom} y2={bottom} stroke="var(--color-border2)" strokeWidth={1} aria-hidden="true" />
      </svg>
      <ul data-testid="history-legend" className="m-0 mt-1 flex list-none flex-wrap gap-x-3 gap-y-1 p-0 text-xs">
        {series.map((s, i) => (
          <li key={i} data-testid={`history-legend-${i}`} className="mono flex items-center gap-1">
            <svg width={18} height={8} aria-hidden="true" className="shrink-0">
              <line
                x1={0}
                x2={18}
                y1={4}
                y2={4}
                stroke={seriesColor(i)}
                strokeWidth={2}
                strokeDasharray={seriesDash(i)}
              />
            </svg>
            {s.container}
          </li>
        ))}
      </ul>
    </figure>
  );
}
