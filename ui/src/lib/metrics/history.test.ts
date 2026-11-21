/**
 * CS-32 slice 32-3 acceptance tests — pure history helpers
 * (openspec/changes/cs-32-metrics/design.md §2/§3, ui-ux.md §4/§7).
 * READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import {
  chartScale,
  cpuLimitMillis,
  discoveryBanner,
  DISCOVERY_FORBIDDEN_HINT,
  formatBytes,
  formatCpu,
  formatRatio,
  formatValue,
  HISTORY_METRICS,
  HISTORY_REFRESH_FLOOR_MS,
  HISTORY_WINDOWS,
  historyBanner,
  latestValue,
  metricLabel,
  polylinePoints,
  seriesPath,
  sourceLabel,
  throttleApplicable,
  historyWindowLabel,
  type ChartBox,
} from "./history";
import type { PromUnavailableReason } from "../bindings";
import { promPoints, PROM_END, PROM_START_1H, PROM_HISTORY_CPU, PROM_HISTORY_MEM, PROM_PROXY_FORBIDDEN_HINT } from "./fixtures";

const MI = 1024 * 1024;
const BOX: ChartBox = { width: 400, height: 200, padLeft: 40, padRight: 10, padTop: 10, padBottom: 30 };
const RANGE = { start: 1000, end: 2000 };
const pt = (t: number, v: number | null) => ({ t, v });

describe("constants and labels", () => {
  it("pins the floor, windows and metrics", () => {
    expect(HISTORY_REFRESH_FLOOR_MS).toBe(15_000);
    expect(HISTORY_WINDOWS).toEqual(["15m", "1h", "6h", "24h"]);
    expect(HISTORY_METRICS).toEqual(["cpuUsage", "memoryWorkingSet", "cpuThrottling"]);
  });

  it("historyWindowLabel / metricLabel", () => {
    expect(HISTORY_WINDOWS.map(historyWindowLabel)).toEqual(["15 min", "1 h", "6 h", "24 h"]);
    expect(HISTORY_METRICS.map(metricLabel)).toEqual(["CPU", "Memory", "Throttling"]);
  });
});

describe("chartScale", () => {
  const series = [{ container: "api", points: [pt(1000, 0.1), pt(1500, 0.4), pt(2000, 0.2)] }];

  it("maps the time range linearly onto the plot area and clamps outside it", () => {
    const s = chartScale(series, RANGE, BOX, "cpuUsage");
    expect(s.x(1000)).toBeCloseTo(BOX.padLeft, 6);
    expect(s.x(2000)).toBeCloseTo(BOX.width - BOX.padRight, 6);
    expect(s.x(1500)).toBeCloseTo((BOX.padLeft + BOX.width - BOX.padRight) / 2, 6);
    expect(s.x(500)).toBeCloseTo(BOX.padLeft, 6);
    expect(s.x(9999)).toBeCloseTo(BOX.width - BOX.padRight, 6);
  });

  it("maps 0 to the bottom and yMax to the top; yMax covers the data", () => {
    const s = chartScale(series, RANGE, BOX, "cpuUsage");
    expect(s.yMax).toBeGreaterThanOrEqual(0.4);
    expect(s.y(0)).toBeCloseTo(BOX.height - BOX.padBottom, 6);
    expect(s.y(s.yMax)).toBeCloseTo(BOX.padTop, 6);
    expect(s.y(0.4)).toBeLessThan(s.y(0.1)); // larger value = higher on screen
    expect(s.y(s.yMax * 10)).toBeCloseTo(BOX.padTop, 6); // clamped
    expect(s.y(-5)).toBeCloseTo(BOX.height - BOX.padBottom, 6);
  });

  it("yTicks ascend from 0 to yMax with 2..6 entries", () => {
    const { yTicks, yMax } = chartScale(series, RANGE, BOX, "cpuUsage");
    expect(yTicks.length).toBeGreaterThanOrEqual(2);
    expect(yTicks.length).toBeLessThanOrEqual(6);
    expect(yTicks[0]).toBe(0);
    expect(yTicks[yTicks.length - 1]).toBeCloseTo(yMax, 9);
    for (let i = 1; i < yTicks.length; i++) expect(yTicks[i]).toBeGreaterThan(yTicks[i - 1]);
  });

  it("ignores gaps and non-finite values when sizing; all-zero or empty data still has yMax > 0", () => {
    const withGaps = [{ container: "a", points: [pt(1000, null), pt(1200, Number.NaN), pt(1400, Infinity), pt(1600, 2)] }];
    const s = chartScale(withGaps, RANGE, BOX, "memoryWorkingSet");
    expect(s.yMax).toBeGreaterThanOrEqual(2);
    expect(Number.isFinite(s.yMax)).toBe(true);
    for (const data of [[{ container: "z", points: [pt(1000, 0), pt(2000, 0)] }], [], [{ container: "e", points: [] }]]) {
      const z = chartScale(data, RANGE, BOX, "cpuUsage");
      expect(z.yMax).toBeGreaterThan(0);
      expect(Number.isFinite(z.y(0))).toBe(true);
    }
  });

  it("throttling is a ratio: yMax is exactly 1 while the data stays within 0..1", () => {
    const data = [{ container: "api", points: [pt(1000, 0.05), pt(2000, 0.12)] }];
    expect(chartScale(data, RANGE, BOX, "cpuThrottling").yMax).toBe(1);
  });

  it("never returns NaN for a degenerate range (end <= start)", () => {
    const s = chartScale(series, { start: 1000, end: 1000 }, BOX, "cpuUsage");
    expect(Number.isFinite(s.x(1000))).toBe(true);
    expect(Number.isFinite(s.x(5))).toBe(true);
    const r = chartScale(series, { start: 2000, end: 1000 }, BOX, "cpuUsage");
    expect(Number.isFinite(r.x(1500))).toBe(true);
  });
});

describe("seriesPath (gap-aware) / polylinePoints", () => {
  const scale = chartScale([{ container: "a", points: [pt(1000, 1), pt(2000, 1)] }], RANGE, BOX, "cpuUsage");

  it("one segment for a continuous series, coordinates from the scale", () => {
    const segs = seriesPath([pt(1000, 0.2), pt(1500, 0.4), pt(2000, 0.1)], scale);
    expect(segs).toHaveLength(1);
    expect(segs[0]).toHaveLength(3);
    expect(segs[0][0].x).toBeCloseTo(scale.x(1000), 6);
    expect(segs[0][0].y).toBeCloseTo(scale.y(0.2), 6);
    expect(segs[0][2].x).toBeCloseTo(scale.x(2000), 6);
  });

  it("a gap (null / NaN / Infinity) breaks the line — never interpolated, never drawn as 0", () => {
    const segs = seriesPath([pt(1000, 0.2), pt(1200, null), pt(1400, 0.3), pt(1600, 0.4), pt(1800, Number.NaN), pt(2000, 0.1)], scale);
    expect(segs.map((s) => s.length)).toEqual([1, 2, 1]);
    for (const s of segs) for (const p of s) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    // no point sits at the zero baseline unless the value was really 0
    for (const s of segs) for (const p of s) expect(p.y).toBeLessThan(BOX.height - BOX.padBottom);
  });

  it("empty / all-gap series -> no segments (and no error)", () => {
    expect(seriesPath([], scale)).toEqual([]);
    expect(seriesPath([pt(1000, null), pt(1500, null)], scale)).toEqual([]);
  });

  it("a real 0 is a point on the baseline, not a gap", () => {
    const segs = seriesPath([pt(1000, 0), pt(2000, 0)], scale);
    expect(segs).toHaveLength(1);
    expect(segs[0][0].y).toBeCloseTo(BOX.height - BOX.padBottom, 6);
  });

  it("polylinePoints formats `x,y x,y` with at most 2 decimals", () => {
    expect(polylinePoints([{ x: 1, y: 2 }, { x: 3.456, y: 4 }])).toBe("1,2 3.46,4");
    expect(polylinePoints([{ x: 10.5, y: 20.1 }])).toBe("10.5,20.1");
    expect(polylinePoints([])).toBe("");
  });
});

describe("latestValue", () => {
  it("is the last finite value, skipping trailing gaps; null when none", () => {
    expect(latestValue([pt(1, 0.1), pt(2, 0.3), pt(3, null)])).toBe(0.3);
    expect(latestValue([pt(1, null), pt(2, Number.NaN)])).toBeNull();
    expect(latestValue([])).toBeNull();
    expect(latestValue([pt(1, 0)])).toBe(0);
  });
});

describe("formatting", () => {
  it("formatCpu: millicores below 1 core, cores above (CS-17 rule)", () => {
    expect(formatCpu(0.25)).toBe("250m");
    expect(formatCpu(0.253)).toBe("253m");
    expect(formatCpu(0.012)).toBe("12m");
    expect(formatCpu(0)).toBe("0m");
    expect(formatCpu(1)).toBe("1");
    expect(formatCpu(1.5)).toBe("1.5");
    expect(formatCpu(2)).toBe("2");
  });

  it("formatBytes uses binary units like CS-17", () => {
    expect(formatBytes(256 * MI)).toBe("256Mi");
    expect(formatBytes(1.5 * 1024 * MI)).toBe("1.5Gi");
    expect(formatBytes(512 * 1024)).toBe("512Ki");
  });

  it("formatRatio: ratio 0..1 as a percentage", () => {
    expect(formatRatio(0.12)).toBe("12 %");
    expect(formatRatio(0)).toBe("0 %");
    expect(formatRatio(1)).toBe("100 %");
  });

  it("a missing / invalid number is `—`, never 0", () => {
    for (const f of [formatCpu, formatBytes, formatRatio]) {
      expect(f(null)).toBe("—");
      expect(f(Number.NaN)).toBe("—");
      expect(f(Infinity)).toBe("—");
      expect(f(-1)).toBe("—");
    }
  });

  it("formatValue dispatches on the metric", () => {
    expect(formatValue("cpuUsage", 0.25)).toBe("250m");
    expect(formatValue("memoryWorkingSet", 256 * MI)).toBe("256Mi");
    expect(formatValue("cpuThrottling", 0.12)).toBe("12 %");
    expect(formatValue("cpuUsage", null)).toBe("—");
  });
});

describe("historyBanner", () => {
  const REASONS: PromUnavailableReason[] = [
    "forbidden", "serviceNotFound", "noEndpoints", "queryRejected", "noData", "timeout", "tooLarge", "invalidResponse", "error",
  ];

  it("available -> null", () => {
    expect(historyBanner({ state: "available" })).toBeNull();
  });

  it("every reason has a non-empty, distinct title; the hint is passed through verbatim", () => {
    const titles = REASONS.map((reason) => {
      const b = historyBanner({ state: "unavailable", reason, hint: `hint for ${reason}` });
      expect(b).not.toBeNull();
      expect(b!.title.trim().length).toBeGreaterThan(0);
      expect(b!.hint).toBe(`hint for ${reason}`);
      return b!.title;
    });
    expect(new Set(titles).size).toBe(REASONS.length);
  });

  it("only noData is the `noData` kind; everything else is an `error`", () => {
    for (const reason of REASONS) {
      const b = historyBanner({ state: "unavailable", reason, hint: "h" });
      expect(b!.kind).toBe(reason === "noData" ? "noData" : "error");
    }
  });

  it("an unknown future reason still yields a generic banner", () => {
    const b = historyBanner({ state: "unavailable", reason: "brandNew" as PromUnavailableReason, hint: "h" });
    expect(b).not.toBeNull();
    expect(b!.title.length).toBeGreaterThan(0);
  });
});

describe("discoveryBanner (G2-32-2 LOW-1)", () => {
  it("available -> null", () => {
    expect(discoveryBanner({ state: "available" })).toBeNull();
  });

  it("forbidden -> the discovery-specific static hint, NOT the services/proxy hint", () => {
    const b = discoveryBanner({ state: "unavailable", reason: "forbidden", hint: PROM_PROXY_FORBIDDEN_HINT });
    expect(b).not.toBeNull();
    expect(b!.hint).toBe(DISCOVERY_FORBIDDEN_HINT);
    expect(DISCOVERY_FORBIDDEN_HINT).toMatch(/list/i);
    expect(DISCOVERY_FORBIDDEN_HINT).toMatch(/Services/);
    expect(DISCOVERY_FORBIDDEN_HINT).toMatch(/cluster-wide/);
    expect(DISCOVERY_FORBIDDEN_HINT).toContain("namespace/service:port");
    expect(DISCOVERY_FORBIDDEN_HINT).not.toContain("services/proxy");
    expect(b!.kind).toBe("error");
  });

  it("other reasons keep the server-provided static hint", () => {
    const b = discoveryBanner({ state: "unavailable", reason: "timeout", hint: "no response in time" });
    expect(b!.hint).toBe("no response in time");
    expect(b!.title.length).toBeGreaterThan(0);
  });
});

describe("sourceLabel", () => {
  it("rate metrics: `prometheus · rate[5m] · 1 h · step 15 s`", () => {
    expect(sourceLabel(PROM_HISTORY_CPU)).toBe("prometheus · rate[5m] · 1 h · step 15 s");
    expect(sourceLabel({ metric: "cpuThrottling", window: "6h", stepSecs: 16, rateWindow: "5m" })).toBe(
      "prometheus · rate[5m] · 6 h · step 16 s",
    );
  });

  it("memory: `prometheus · working set · 1 h · step 15 s`; 24 h shows the clamped step", () => {
    expect(sourceLabel(PROM_HISTORY_MEM)).toBe("prometheus · working set · 1 h · step 15 s");
    expect(sourceLabel({ metric: "memoryWorkingSet", window: "24h", stepSecs: 62, rateWindow: null })).toBe(
      "prometheus · working set · 24 h · step 62 s",
    );
  });
});

describe("throttleApplicable / cpuLimitMillis", () => {
  it("only a positive finite limit makes throttling meaningful", () => {
    expect(throttleApplicable(500)).toBe(true);
    expect(throttleApplicable(1)).toBe(true);
    expect(throttleApplicable(null)).toBe(false);
    expect(throttleApplicable(0)).toBe(false);
    expect(throttleApplicable(-5)).toBe(false);
    expect(throttleApplicable(Number.NaN)).toBe(false);
    expect(throttleApplicable(Infinity)).toBe(false);
  });

  it("parses the cpu limit quantity into millicores", () => {
    const cpu = (value: string) => [{ resource: "memory", value: "512Mi" }, { resource: "cpu", value }];
    expect(cpuLimitMillis(cpu("500m"))).toBe(500);
    expect(cpuLimitMillis(cpu("1"))).toBe(1000);
    expect(cpuLimitMillis(cpu("0.5"))).toBe(500);
    expect(cpuLimitMillis(cpu("2"))).toBe(2000);
    expect(cpuLimitMillis(cpu("1500m"))).toBe(1500);
  });

  it("no cpu entry, zero or garbage -> null (so throttling is `n/a`)", () => {
    expect(cpuLimitMillis([])).toBeNull();
    expect(cpuLimitMillis([{ resource: "memory", value: "512Mi" }])).toBeNull();
    for (const bad of ["0", "0m", "", "abc", "-1", "NaN", "1e3x"]) {
      expect(cpuLimitMillis([{ resource: "cpu", value: bad }])).toBeNull();
    }
  });
});

describe("fixtures sanity", () => {
  it("promPoints ends at PROM_END on a 15 s grid inside the 1 h window", () => {
    const pts = promPoints([1, 2, 3]);
    expect(pts[pts.length - 1].t).toBe(PROM_END);
    expect(pts[0].t).toBeGreaterThanOrEqual(PROM_START_1H);
  });
});
