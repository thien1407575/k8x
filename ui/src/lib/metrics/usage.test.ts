/**
 * CS-17 acceptance tests — usage display helpers + refresh gate
 * (openspec/changes/cs-17-pod-metrics/design.md §TypeScript; UXR-30).
 */
import { describe, expect, it } from "vitest";
import type { MetricsListState, PodUsageList_Serialize, PodUsageSummary_Serialize } from "../bindings";
import {
  MANUAL_REFRESH_MIN_MS,
  NO_VALUE,
  RefreshGate,
  USAGE_REFRESH_FLOOR_MS,
  USAGE_SOURCE_LABEL,
  formatCpuMillis,
  formatMemoryBytes,
  formatPercent,
  indexUsage,
  reasonLabel,
  sampleLabel,
  usageCell,
  usageKey,
} from "./usage";

const KI = 1024;
const MI = 1024 * KI;
const GI = 1024 * MI;

describe("constants", () => {
  it("are frozen", () => {
    expect(USAGE_SOURCE_LABEL).toBe("metrics-server");
    expect(NO_VALUE).toBe("—");
    expect(USAGE_REFRESH_FLOOR_MS).toBe(15_000);
    expect(MANUAL_REFRESH_MIN_MS).toBe(1_000);
  });
});

describe("formatCpuMillis", () => {
  it("shows millicores below one core", () => {
    expect(formatCpuMillis(0)).toBe("0m");
    expect(formatCpuMillis(1)).toBe("1m");
    expect(formatCpuMillis(250)).toBe("250m");
    expect(formatCpuMillis(999)).toBe("999m");
    expect(formatCpuMillis(12.2)).toBe("13m");
  });

  it("shows cores from one core, 2 decimals, trimmed", () => {
    expect(formatCpuMillis(1000)).toBe("1");
    expect(formatCpuMillis(1500)).toBe("1.5");
    expect(formatCpuMillis(2050)).toBe("2.05");
    expect(formatCpuMillis(1234)).toBe("1.23");
    expect(formatCpuMillis(12000)).toBe("12");
  });

  it("never invents a number", () => {
    expect(formatCpuMillis(null)).toBe("—");
    expect(formatCpuMillis(-1)).toBe("—");
    expect(formatCpuMillis(Number.NaN)).toBe("—");
  });
});

describe("formatMemoryBytes", () => {
  it("uses binary Ki below 1 MiB (rounded up)", () => {
    expect(formatMemoryBytes(0)).toBe("0Ki");
    expect(formatMemoryBytes(512)).toBe("1Ki");
    expect(formatMemoryBytes(1536)).toBe("2Ki");
  });

  it("uses Mi below 1 GiB (1 decimal, trimmed)", () => {
    expect(formatMemoryBytes(MI)).toBe("1Mi");
    expect(formatMemoryBytes(1.5 * MI)).toBe("1.5Mi");
    expect(formatMemoryBytes(128 * MI)).toBe("128Mi");
    expect(formatMemoryBytes(176 * MI)).toBe("176Mi");
  });

  it("uses Gi from 1 GiB (2 decimals, trimmed) — exact above 4 GiB", () => {
    expect(formatMemoryBytes(GI)).toBe("1Gi");
    expect(formatMemoryBytes(1.25 * GI)).toBe("1.25Gi");
    expect(formatMemoryBytes(8 * GI)).toBe("8Gi");
  });

  it("never invents a number", () => {
    expect(formatMemoryBytes(null)).toBe("—");
    expect(formatMemoryBytes(-5)).toBe("—");
  });
});

describe("formatPercent", () => {
  it("names the missing reference instead of computing a %", () => {
    expect(formatPercent(null, null, "request")).toBe("no request");
    expect(formatPercent(null, null, "limit")).toBe("no limit");
  });

  it("shows — when usage is unknown and the % otherwise (may exceed 100)", () => {
    expect(formatPercent(null, 250, "request")).toBe("—");
    expect(formatPercent(50, 250, "request")).toBe("50%");
    expect(formatPercent(0, 250, "limit")).toBe("0%");
    expect(formatPercent(310, 100, "request")).toBe("310%");
  });
});

describe("reasonLabel", () => {
  const ALL = [
    "metricsApiUnavailable",
    "forbidden",
    "podTooNew",
    "podNotRunning",
    "noSample",
    "stale",
    "timeout",
    "tooLarge",
    "invalidResponse",
    "error",
  ] as const;

  it("pins the user-facing copy of the main reasons", () => {
    expect(reasonLabel("metricsApiUnavailable")).toBe("metrics-server not available");
    expect(reasonLabel("forbidden")).toBe("no permission for metrics.k8s.io");
    expect(reasonLabel("podTooNew")).toBe("pod too new — first sample pending");
    expect(reasonLabel("stale")).toBe("sample too old");
  });

  it("gives every reason a distinct non-empty label without digits", () => {
    const labels = ALL.map((r) => reasonLabel(r));
    expect(new Set(labels).size).toBe(ALL.length);
    for (const l of labels) {
      expect(l.length).toBeGreaterThan(5);
      // No numeric codes in labels; the API group NAME `metrics.k8s.io` is
      // allowed (architect ruling — it is pinned verbatim for `forbidden`).
      expect(l.replaceAll("metrics.k8s.io", "")).not.toMatch(/\d/);
    }
  });

  it("falls back for reasons added later in Rust (additive enum)", () => {
    expect(reasonLabel("somethingNew")).toBe("metrics unavailable");
  });
});

describe("sampleLabel", () => {
  const available = { state: "available", timestamp: "2026-11-12T09:59:30Z", windowSecs: 30, ageSecs: 12 } as const;

  it("labels source, window and age", () => {
    expect(sampleLabel(available, 0)).toBe("metrics-server · 30s window · 12s ago");
    expect(sampleLabel(available, 50_900)).toBe("metrics-server · 30s window · 1m ago");
    expect(sampleLabel({ ...available, ageSecs: 7200 }, 0)).toBe("metrics-server · 30s window · 2h ago");
  });

  it("omits an unknown window and labels unavailable samples", () => {
    expect(sampleLabel({ ...available, windowSecs: null }, 0)).toBe("metrics-server · 12s ago");
    expect(sampleLabel({ state: "unavailable", reason: "forbidden", hint: "h" }, 0)).toBe(
      "metrics-server · unavailable",
    );
  });
});

function summary(over: Partial<PodUsageSummary_Serialize> = {}): PodUsageSummary_Serialize {
  return {
    namespace: "checkout",
    name: "checkout-api-6b8d7f5c9-q8f2j",
    usage: { cpuMillis: 130, memoryBytes: 144 * MI },
    sample: { state: "available", timestamp: "2026-11-12T09:59:30Z", windowSecs: 30, ageSecs: 5 },
    ...over,
  };
}

describe("usageKey / indexUsage", () => {
  it("keys by namespace/name like the table row key", () => {
    expect(usageKey("checkout", "web-1")).toBe("checkout/web-1");
    const list: PodUsageList_Serialize = {
      source: "metricsServer",
      state: { state: "available" },
      items: [summary(), summary({ namespace: "payments", name: "web-1" })],
      truncated: false,
    };
    const index = indexUsage(list);
    expect(index.size).toBe(2);
    expect(index.get("checkout/checkout-api-6b8d7f5c9-q8f2j")?.usage.cpuMillis).toBe(130);
    expect(index.get("payments/web-1")).toBeDefined();
  });
});

describe("usageCell", () => {
  const available: MetricsListState = { state: "available" };

  it("formats usage with source + age in the tooltip; memory says working set", () => {
    expect(usageCell(summary(), "cpu", available, 0)).toEqual({
      text: "130m",
      title: "130m · metrics-server · 30s window · 5s ago",
    });
    expect(usageCell(summary(), "memory", available, 0)).toEqual({
      text: "144Mi",
      title: "144Mi working set · metrics-server · 30s window · 5s ago",
    });
  });

  it("never shows 0 for missing data: list unavailable, not loaded, no item, stale item", () => {
    const down: MetricsListState = { state: "unavailable", reason: "metricsApiUnavailable", hint: "install it" };
    expect(usageCell(summary(), "cpu", down, 0)).toEqual({
      text: "—",
      title: "metrics-server not available — install it",
    });
    expect(usageCell(undefined, "cpu", null, 0)).toEqual({ text: "—", title: "metrics not loaded" });
    expect(usageCell(undefined, "memory", available, 0)).toEqual({ text: "—", title: "no sample for this pod" });
    const stale = summary({
      usage: { cpuMillis: null, memoryBytes: null },
      sample: { state: "unavailable", reason: "stale", hint: "check metrics-server" },
    });
    expect(usageCell(stale, "cpu", available, 0)).toEqual({
      text: "—",
      title: "sample too old — check metrics-server",
    });
  });
});

function clock(start = 1_000_000) {
  let t = start;
  return {
    now: () => t,
    advance: (ms: number) => {
      t += ms;
    },
  };
}

describe("RefreshGate", () => {
  it("allows one request at a time (no stacking)", () => {
    const c = clock();
    const gate = new RefreshGate(USAGE_REFRESH_FLOOR_MS, c.now);
    expect(gate.tryStart()).toBe(true);
    expect(gate.inFlight).toBe(true);
    c.advance(60_000);
    expect(gate.tryStart()).toBe(false);
    expect(gate.tryStart(true)).toBe(false);
    gate.finish();
    expect(gate.inFlight).toBe(false);
    expect(gate.tryStart()).toBe(true);
  });

  it("enforces the floor between automatic refreshes (measured from the previous start)", () => {
    const c = clock();
    const gate = new RefreshGate(USAGE_REFRESH_FLOOR_MS, c.now);
    expect(gate.tryStart()).toBe(true);
    gate.finish();
    c.advance(USAGE_REFRESH_FLOOR_MS - 1);
    expect(gate.tryStart()).toBe(false);
    c.advance(1);
    expect(gate.tryStart()).toBe(true);
  });

  it("clamps a smaller floor up to USAGE_REFRESH_FLOOR_MS", () => {
    const c = clock();
    const gate = new RefreshGate(500, c.now);
    expect(gate.tryStart()).toBe(true);
    gate.finish();
    c.advance(1_000);
    expect(gate.tryStart()).toBe(false);
    c.advance(USAGE_REFRESH_FLOOR_MS);
    expect(gate.tryStart()).toBe(true);
  });

  it("lets a manual refresh bypass the floor but not the manual minimum", () => {
    const c = clock();
    const gate = new RefreshGate(USAGE_REFRESH_FLOOR_MS, c.now);
    expect(gate.tryStart()).toBe(true);
    gate.finish();
    c.advance(MANUAL_REFRESH_MIN_MS - 1);
    expect(gate.tryStart(true)).toBe(false);
    c.advance(1);
    expect(gate.tryStart(true)).toBe(true);
  });

  it("refuses everything after dispose", () => {
    const c = clock();
    const gate = new RefreshGate(USAGE_REFRESH_FLOOR_MS, c.now);
    expect(gate.tryStart()).toBe(true);
    gate.dispose();
    gate.finish();
    c.advance(10 * USAGE_REFRESH_FLOOR_MS);
    expect(gate.tryStart()).toBe(false);
    expect(gate.tryStart(true)).toBe(false);
  });
});
