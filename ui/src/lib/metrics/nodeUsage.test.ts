/**
 * CS-29a slice 29-3 acceptance tests (RED, planner-written, READ-ONLY for the
 * implementer) — pure node-usage helpers `lib/metrics/nodeUsage.ts`.
 * Contract: openspec/changes/cs-29-metrics/{design.md §TypeScript, ui-ux.md
 * §29a}; UXR-30 / DECISIONS #30: `%` of ALLOCATABLE (never clamped), a missing
 * number is `—` (never `0`), source + sample age on every number.
 */
import { describe, expect, it } from "vitest";
import type { MetricsListState, NodeUsageList } from "../api";
import {
  NODE_USAGE_NO_ALLOC,
  NODE_USAGE_NO_MEM,
  NODE_USAGE_NO_SAMPLE,
  NODE_USAGE_OK,
  NODE_USAGE_OVER,
  NODE_USAGE_ZERO,
} from "./fixtures";
import {
  TOP_BY_CPU,
  compareUsage,
  indexNodeUsage,
  nextUsageSort,
  nodeUsageBanner,
  nodeUsageCell,
  nodeUsageKey,
  usageSortValue,
  type UsageSort,
} from "./nodeUsage";
import { reasonLabel } from "./usage";

const AVAILABLE: MetricsListState = { state: "available" };
const UNAVAILABLE = {
  state: "unavailable",
  reason: "metricsApiUnavailable",
  hint: "metrics.k8s.io is not served — install metrics-server and retry",
} as const satisfies MetricsListState;
const FORBIDDEN = {
  state: "unavailable",
  reason: "forbidden",
  hint: "grant get/list on nodes.metrics.k8s.io (RBAC)",
} as const satisfies MetricsListState;

describe("nodeUsageKey / indexNodeUsage", () => {
  it("the key is the node name", () => {
    expect(nodeUsageKey("node-a")).toBe("node-a");
  });

  it("indexes every item by node name", () => {
    const list: NodeUsageList = {
      source: "metricsServer",
      state: AVAILABLE,
      items: [structuredClone(NODE_USAGE_OK), structuredClone(NODE_USAGE_NO_MEM)],
      truncated: false,
    };
    const index = indexNodeUsage(list);
    expect(index.size).toBe(2);
    expect(index.get("node-a")?.usage.cpuMillis).toBe(1500);
    expect(index.get("node-nomem")?.usage.memoryBytes).toBeNull();
    expect(index.get("missing")).toBeUndefined();
  });
});

describe("nodeUsageCell — values (% of allocatable)", () => {
  it("cpu: '<usage> · <pct>%' with the allocatable / source / window / age tooltip", () => {
    expect(nodeUsageCell(NODE_USAGE_OK, "cpu", AVAILABLE, 0)).toEqual({
      text: "1.5 · 75%",
      title: "75% of allocatable (2) · metrics-server · 20s window · 10s ago",
    });
  });

  it("the sample age advances with the time since the list was received", () => {
    expect(nodeUsageCell(NODE_USAGE_OK, "cpu", AVAILABLE, 5_000).title).toBe(
      "75% of allocatable (2) · metrics-server · 20s window · 15s ago",
    );
  });

  it("memory: working-set usage and percent of allocatable memory", () => {
    const cell = nodeUsageCell(NODE_USAGE_OK, "memory", AVAILABLE, 0);
    expect(cell.text).toBe("2Gi · 25%");
    expect(cell.title).toContain("25% of allocatable (8Gi)");
    expect(cell.title).toContain("metrics-server · 20s window · 10s ago");
  });

  it("over 100% shows the real number, never clamped", () => {
    expect(nodeUsageCell(NODE_USAGE_OVER, "cpu", AVAILABLE, 0).text).toBe("3 · 150%");
    expect(nodeUsageCell(NODE_USAGE_OVER, "memory", AVAILABLE, 0).text).toBe("10Gi · 125%");
  });

  it("a real zero stays a number", () => {
    expect(nodeUsageCell(NODE_USAGE_ZERO, "cpu", AVAILABLE, 0).text).toBe("0m · 0%");
    expect(nodeUsageCell(NODE_USAGE_ZERO, "memory", AVAILABLE, 0).text).toBe("0Ki · 0%");
  });

  it("allocatable unknown → just the usage, title 'allocatable unknown'", () => {
    expect(nodeUsageCell(NODE_USAGE_NO_ALLOC, "cpu", AVAILABLE, 0)).toEqual({
      text: "500m",
      title: "allocatable unknown",
    });
    expect(nodeUsageCell(NODE_USAGE_NO_ALLOC, "memory", AVAILABLE, 0).text).toBe("1Gi");
  });
});

describe("nodeUsageCell — missing is — (never 0), with the reason", () => {
  it("a missing memory sample on an otherwise sampled node → — (cpu unaffected)", () => {
    const mem = nodeUsageCell(NODE_USAGE_NO_MEM, "memory", AVAILABLE, 0);
    expect(mem.text).toBe("—");
    expect(mem.title).not.toBe("");
    expect(nodeUsageCell(NODE_USAGE_NO_MEM, "cpu", AVAILABLE, 0).text).toBe("300m · 15%");
  });

  it("a node whose sample is unavailable → — with 'reason — hint' (reasonLabel copy table)", () => {
    const sample = NODE_USAGE_NO_SAMPLE.sample;
    if (sample.state !== "unavailable") throw new Error("fixture changed");
    for (const kind of ["cpu", "memory"] as const) {
      const cell = nodeUsageCell(NODE_USAGE_NO_SAMPLE, kind, AVAILABLE, 0);
      expect(cell.text).toBe("—");
      expect(cell.title).toBe(`${reasonLabel(sample.reason)} — ${sample.hint}`);
    }
  });

  it("a node absent from the list → — with a 'no sample' reason", () => {
    const cell = nodeUsageCell(undefined, "cpu", AVAILABLE, 0);
    expect(cell.text).toBe("—");
    expect(cell.title).toMatch(/no sample/i);
  });

  it("list unavailable → — with the list reason copy and the Rust hint", () => {
    const cell = nodeUsageCell(undefined, "cpu", FORBIDDEN, 0);
    expect(cell.text).toBe("—");
    expect(cell.title).toBe(`${reasonLabel("forbidden")} — grant get/list on nodes.metrics.k8s.io (RBAC)`);
    // the list state wins over a row that happens to be present
    expect(nodeUsageCell(NODE_USAGE_OK, "cpu", FORBIDDEN, 0).text).toBe("—");
  });

  it("not loaded yet (state null) → the loading cell '…', never 0", () => {
    const cell = nodeUsageCell(undefined, "cpu", null, 0);
    expect(cell.text).toBe("…");
    expect(cell.title).toMatch(/load/i);
  });

  it("untrusted hint text is returned as plain text (no markup interpretation)", () => {
    const hostile: MetricsListState = { state: "unavailable", reason: "error", hint: "<img src=x onerror=alert(1)>" };
    expect(nodeUsageCell(undefined, "cpu", hostile, 0).title).toBe(`${reasonLabel("error")} — <img src=x onerror=alert(1)>`);
  });
});

describe("nodeUsageBanner — one line when the whole list is unavailable", () => {
  it("unavailable → 'metrics unavailable: <reason copy> — <hint>'", () => {
    expect(nodeUsageBanner(UNAVAILABLE)).toBe(
      `metrics unavailable: ${reasonLabel("metricsApiUnavailable")} — ${UNAVAILABLE.hint}`,
    );
    expect(nodeUsageBanner(FORBIDDEN)).toBe(`metrics unavailable: ${reasonLabel("forbidden")} — ${FORBIDDEN.hint}`);
  });

  it("available or not loaded → no banner", () => {
    expect(nodeUsageBanner(AVAILABLE)).toBeNull();
    expect(nodeUsageBanner(null)).toBeNull();
  });
});

describe("usageSortValue — raw numbers, not display text", () => {
  it("returns millicores / working-set bytes", () => {
    expect(usageSortValue(NODE_USAGE_OK, "cpu")).toBe(1500);
    expect(usageSortValue(NODE_USAGE_OK, "memory")).toBe(2 * 1024 * 1024 * 1024);
  });

  it("a real zero is 0; missing is null", () => {
    expect(usageSortValue(NODE_USAGE_ZERO, "cpu")).toBe(0);
    expect(usageSortValue(NODE_USAGE_NO_MEM, "memory")).toBeNull();
    expect(usageSortValue(NODE_USAGE_NO_SAMPLE, "cpu")).toBeNull();
    expect(usageSortValue(undefined, "cpu")).toBeNull();
  });
});

describe("compareUsage — null last in both directions", () => {
  const sign = (n: number) => Math.sign(n);

  it("ascending / descending on numbers", () => {
    expect(sign(compareUsage(1, 2, "asc"))).toBe(-1);
    expect(sign(compareUsage(2, 1, "asc"))).toBe(1);
    expect(sign(compareUsage(1, 2, "desc"))).toBe(1);
    expect(sign(compareUsage(2, 1, "desc"))).toBe(-1);
    expect(compareUsage(5, 5, "asc")).toBe(0);
    expect(compareUsage(5, 5, "desc")).toBe(0);
  });

  it("null sorts after every number whatever the direction; 0 is a number", () => {
    for (const dir of ["asc", "desc"] as const) {
      expect(sign(compareUsage(null, 5, dir)), `null vs 5 ${dir}`).toBe(1);
      expect(sign(compareUsage(5, null, dir)), `5 vs null ${dir}`).toBe(-1);
      expect(sign(compareUsage(null, 0, dir)), `null vs 0 ${dir}`).toBe(1);
      expect(compareUsage(null, null, dir)).toBe(0);
    }
  });

  it("sorting a list with Array.sort puts missing last in both directions", () => {
    const values = [300, null, 1500, 0, null, 900];
    expect([...values].sort((a, b) => compareUsage(a, b, "desc"))).toEqual([1500, 900, 300, 0, null, null]);
    expect([...values].sort((a, b) => compareUsage(a, b, "asc"))).toEqual([0, 300, 900, 1500, null, null]);
  });
});

describe("nextUsageSort — header click cycles asc → desc → off (CS-06b-2b)", () => {
  it("cycles on the same kind", () => {
    const asc = nextUsageSort(null, "cpu");
    expect(asc).toEqual({ kind: "cpu", dir: "asc" });
    const desc = nextUsageSort(asc, "cpu");
    expect(desc).toEqual({ kind: "cpu", dir: "desc" });
    expect(nextUsageSort(desc, "cpu")).toBeNull();
  });

  it("a click on the other kind starts ascending on it", () => {
    const current: UsageSort = { kind: "cpu", dir: "desc" };
    expect(nextUsageSort(current, "memory")).toEqual({ kind: "memory", dir: "asc" });
  });
});

describe("TOP_BY_CPU — what view.topNodes / view.topPods open with", () => {
  it("is CPU descending", () => {
    expect(TOP_BY_CPU).toEqual({ kind: "cpu", dir: "desc" });
  });
});
