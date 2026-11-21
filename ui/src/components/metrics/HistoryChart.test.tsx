/**
 * CS-32 slice 32-3 acceptance tests — `HistoryChart` (ui-ux.md §6/§7;
 * g2-review N1 / N3). SVG only, one polyline per contiguous run, gaps break
 * the line, no HTML injection, tokens only. READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import HistoryChart, { type HistoryChartProps } from "./HistoryChart";
import { promPoints, PROM_END, PROM_START_1H, PROM_HISTORY_CPU, PROM_HISTORY_GAP, PROM_HISTORY_MEM, PROM_HISTORY_THROTTLE } from "../../lib/metrics/fixtures";

afterEach(() => vi.restoreAllMocks());

const base = (over: Partial<HistoryChartProps> = {}): HistoryChartProps => ({
  series: PROM_HISTORY_CPU.series,
  start: PROM_START_1H,
  end: PROM_END,
  metric: "cpuUsage",
  label: "CPU usage of checkout-api, 1 hour, 2 containers",
  ...over,
});

const lines = (root: ParentNode) => Array.from(root.querySelectorAll("polyline"));

describe("HistoryChart — structure and accessibility", () => {
  it("renders an svg role=img with aria-label, a <title> and a figure root", () => {
    render(<HistoryChart {...base()} />);
    expect(screen.getByTestId("history-chart-figure").tagName.toLowerCase()).toBe("figure");
    const svg = screen.getByTestId("history-chart");
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("role")).toBe("img");
    expect(svg.getAttribute("aria-label")).toBe("CPU usage of checkout-api, 1 hour, 2 containers");
    expect(svg.querySelector("title")?.textContent).toBe("CPU usage of checkout-api, 1 hour, 2 containers");
  });

  it("the legend is real text, one item per series, in series order", () => {
    render(<HistoryChart {...base()} />);
    const legend = screen.getByTestId("history-legend");
    expect(within(legend).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["api", "sidecar"]);
    expect(screen.getByTestId("history-legend-0").textContent).toBe("api");
    expect(screen.getByTestId("history-legend-1").textContent).toBe("sidecar");
  });

  it("uses no HTML canvas / foreignObject / images — SVG elements only", () => {
    const { container } = render(<HistoryChart {...base()} />);
    expect(container.querySelector("canvas, foreignObject, img, iframe, script")).toBeNull();
  });

  it("colours come from tokens: no hex / rgb / hsl literal anywhere in the output", () => {
    const { container } = render(<HistoryChart {...base()} />);
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(container.innerHTML).not.toMatch(/\b(rgb|rgba|hsl|hsla)\(/i);
  });
});

describe("HistoryChart — lines", () => {
  it("one polyline per series when there is no gap, with finite coordinates", () => {
    render(<HistoryChart {...base()} />);
    for (const i of [0, 1]) {
      const group = screen.getByTestId(`history-series-${i}`);
      const ls = lines(group);
      expect(ls).toHaveLength(1);
      const pts = (ls[0].getAttribute("points") ?? "").trim().split(/\s+/);
      expect(pts).toHaveLength(4);
      for (const p of pts) {
        const [x, y] = p.split(",").map(Number);
        expect(Number.isFinite(x) && Number.isFinite(y)).toBe(true);
      }
    }
    expect(lines(screen.getByTestId("history-chart"))).toHaveLength(2);
  });

  it("a gap breaks the line: no polyline spans the missing point", () => {
    render(<HistoryChart {...base({ series: PROM_HISTORY_GAP.series })} />);
    const group = screen.getByTestId("history-series-0");
    const ls = lines(group);
    expect(ls).toHaveLength(2); // [0.1, 0.2] | gap | [0.3, 0.4]
    expect(ls.map((l) => (l.getAttribute("points") ?? "").trim().split(/\s+/).length)).toEqual([2, 2]);
  });

  it("an isolated point is a <circle>, not a zero-length line", () => {
    const series = [{ container: "api", points: promPoints([0.1, null, 0.3, null, 0.5, 0.6]) }];
    render(<HistoryChart {...base({ series })} />);
    const group = screen.getByTestId("history-series-0");
    expect(lines(group)).toHaveLength(1);
    expect(group.querySelectorAll("circle")).toHaveLength(2);
  });

  it("a gap is never drawn as zero: all-gap series draws nothing", () => {
    const series = [{ container: "api", points: promPoints([null, null, null]) }];
    render(<HistoryChart {...base({ series })} />);
    const group = screen.getByTestId("history-series-0");
    expect(lines(group)).toHaveLength(0);
    expect(group.querySelectorAll("circle")).toHaveLength(0);
  });

  it("up to 8 series x 1500 points render as 8 polylines", () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      container: `c${i}`,
      points: promPoints(Array.from({ length: 1500 }, (_, k) => (k % 50) / 100)),
    }));
    render(<HistoryChart {...base({ series: many })} />);
    expect(lines(screen.getByTestId("history-chart"))).toHaveLength(8);
    expect(screen.getAllByTestId(/^history-legend-\d+$/)).toHaveLength(8);
  });
});

describe("HistoryChart — hostile and degenerate input (g2-review N1 / N3)", () => {
  it("N3: a series with zero points renders (empty group + legend) without error", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const series = [{ container: "empty", points: [] }, ...PROM_HISTORY_CPU.series];
    render(<HistoryChart {...base({ series })} />);
    expect(lines(screen.getByTestId("history-series-0"))).toHaveLength(0);
    expect(screen.getByTestId("history-legend-0").textContent).toBe("empty");
    expect(lines(screen.getByTestId("history-series-1"))).toHaveLength(1);
    expect(errors).not.toHaveBeenCalled();
  });

  it("no series at all renders the axes without error", () => {
    expect(() => render(<HistoryChart {...base({ series: [] })} />)).not.toThrow();
    expect(screen.getByTestId("history-chart")).toBeTruthy();
    expect(screen.queryAllByTestId(/^history-legend-\d+$/)).toHaveLength(0);
  });

  it("N1: duplicate container names across series both render, keyed by index, no React key warning", () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const series = [
      { container: "app", points: promPoints([0.1, 0.2, 0.3]) },
      { container: "app", points: promPoints([0.3, 0.2, 0.1]) },
    ];
    render(<HistoryChart {...base({ series })} />);
    expect(screen.getAllByTestId(/^history-series-\d+$/)).toHaveLength(2);
    expect(lines(screen.getByTestId("history-chart"))).toHaveLength(2);
    expect(screen.getByTestId("history-legend-0").textContent).toBe("app");
    expect(screen.getByTestId("history-legend-1").textContent).toBe("app");
    expect(errors).not.toHaveBeenCalled();
  });

  it("a container name is text, never HTML", () => {
    const evil = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=1</script>';
    const series = [{ container: evil, points: promPoints([0.1, 0.2]) }];
    const { container } = render(<HistoryChart {...base({ series, label: `x ${evil}` })} />);
    expect(container.querySelector("img, script")).toBeNull();
    expect(screen.getByTestId("history-legend-0").textContent).toBe(evil);
    expect((window as unknown as { __pwned?: number }).__pwned).toBeUndefined();
  });

  it("non-finite values and out-of-range timestamps never produce NaN coordinates", () => {
    const series = [
      {
        container: "api",
        points: [
          { t: PROM_END - 60, v: Number.NaN },
          { t: PROM_END - 45, v: Infinity },
          { t: PROM_END - 30, v: 0.2 },
          { t: PROM_END + 100_000, v: 0.3 },
          { t: PROM_END - 15, v: 0.4 },
        ],
      },
    ];
    const { container } = render(<HistoryChart {...base({ series })} />);
    expect(container.innerHTML).not.toMatch(/NaN|Infinity|undefined/);
  });
});

describe("HistoryChart — value axis", () => {
  it("tick labels are formatted per metric (throttling as %, memory in Mi)", () => {
    const { container, rerender } = render(<HistoryChart {...base({ series: PROM_HISTORY_THROTTLE.series, metric: "cpuThrottling" })} />);
    const texts = () => Array.from(container.querySelectorAll("svg text")).map((t) => t.textContent ?? "");
    expect(texts().some((t) => /%/.test(t))).toBe(true);
    expect(texts().some((t) => t.includes("100 %"))).toBe(true); // yMax of a ratio is 1
    rerender(<HistoryChart {...base({ series: PROM_HISTORY_MEM.series, metric: "memoryWorkingSet" })} />);
    expect(texts().some((t) => /(Ki|Mi|Gi)$/.test(t))).toBe(true);
  });
});
