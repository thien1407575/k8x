/**
 * CS-H4 H4-15 / H4-16 acceptance — `HistoryChart` (pass-2 planner, READ-ONLY
 * for implementers). Red until `HistoryChart.tsx` is fixed.
 *
 * - H4-15: Rust caps `MAX_SERIES = 8`; the component renders at most the first
 *   8 series in BOTH the chart and the legend (`series.slice(0, 8)`), in order.
 * - H4-16: a time tick whose `Date` is invalid prints "—", never "Invalid Date".
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import HistoryChart, { type HistoryChartProps } from "./HistoryChart";
import { promPoints, PROM_END, PROM_START_1H } from "../../lib/metrics/fixtures";

afterEach(() => vi.restoreAllMocks());

const many = (n: number): HistoryChartProps["series"] =>
  Array.from({ length: n }, (_, i) => ({ container: `c${i}`, points: promPoints([0.1 + i / 100, 0.2, 0.3]) }));

const base = (over: Partial<HistoryChartProps> = {}): HistoryChartProps => ({
  series: many(2),
  start: PROM_START_1H,
  end: PROM_END,
  metric: "cpuUsage",
  label: "CPU usage of p, 1 hour, containers",
  ...over,
});

const seriesGroups = (root: ParentNode) => Array.from(root.querySelectorAll('[data-testid^="history-series-"]'));
const axisTexts = (root: ParentNode) => Array.from(root.querySelectorAll("svg[data-testid='history-chart'] text")).map((t) => t.textContent ?? "");

describe("HistoryChart — H4-15: at most 8 series", () => {
  it("10 series: only the first 8 are drawn", () => {
    const { container } = render(<HistoryChart {...base({ series: many(10) })} />);
    expect(seriesGroups(container)).toHaveLength(8);
    expect(screen.getByTestId("history-series-7")).toBeTruthy();
    expect(screen.queryByTestId("history-series-8")).toBeNull();
    expect(screen.queryByTestId("history-series-9")).toBeNull();
  });

  it("10 series: the legend lists the same first 8, in order", () => {
    render(<HistoryChart {...base({ series: many(10) })} />);
    const legend = screen.getByTestId("history-legend");
    expect(within(legend).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["c0", "c1", "c2", "c3", "c4", "c5", "c6", "c7"]);
    expect(screen.queryByTestId("history-legend-8")).toBeNull();
    expect(screen.queryByText("c8")).toBeNull();
    expect(screen.queryByText("c9")).toBeNull();
  });

  it("chart and legend always agree on the count", () => {
    for (const n of [9, 12, 30]) {
      const { container, unmount } = render(<HistoryChart {...base({ series: many(n) })} />);
      expect(seriesGroups(container)).toHaveLength(8);
      expect(within(screen.getByTestId("history-legend")).getAllByRole("listitem")).toHaveLength(8);
      unmount();
    }
  });

  it("exactly 8 series are all kept; fewer are untouched", () => {
    for (const n of [0, 1, 3, 8]) {
      const { container, unmount } = render(<HistoryChart {...base({ series: many(n) })} />);
      expect(seriesGroups(container)).toHaveLength(n);
      expect(screen.queryAllByRole("listitem")).toHaveLength(n);
      unmount();
    }
  });
});

describe("HistoryChart — H4-16: an invalid date prints an em dash", () => {
  it("out-of-range timestamps never print Invalid Date", () => {
    // 1e13 s * 1000 ms > the 8.64e15 ms Date range: `new Date(..)` is invalid.
    const { container } = render(<HistoryChart {...base({ start: 1e13, end: 1e13 + 3600 })} />);
    const texts = axisTexts(container);
    expect(texts.some((t) => t.includes("Invalid"))).toBe(false);
    expect(texts.filter((t) => t === "—").length).toBeGreaterThanOrEqual(3); // start, middle, end ticks
  });

  it("the whole figure never contains the text Invalid Date", () => {
    const { container } = render(<HistoryChart {...base({ start: 5e15, end: 5e15 + 7200 })} />);
    expect(container.textContent ?? "").not.toContain("Invalid Date");
  });

  it("a normal range still prints real clock labels (no dash, no Invalid)", () => {
    const { container } = render(<HistoryChart {...base()} />);
    const texts = axisTexts(container);
    expect(texts.some((t) => t.includes("Invalid"))).toBe(false);
    expect(texts.some((t) => /\d/.test(t))).toBe(true);
  });
});
