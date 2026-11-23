/**
 * CS-32 32-2 — `prometheusDiscover` / `podHistory` adapters in fixture mode
 * (openspec/changes/cs-32-metrics/design.md §2).
 */
import { describe, expect, it } from "vitest";
import { podHistory, prometheusDiscover } from "./api";
import type { HistoryRequest } from "./api";

const REQUEST: HistoryRequest = {
  selector: { namespace: "checkout", pods: ["checkout-api-6b8d7f5c9-q8f2j"] },
  metric: "cpuUsage",
  window: "1h",
};

describe("api.prometheusDiscover — fixture mode", () => {
  it("returns an available state with a fixed candidate", async () => {
    const d = await prometheusDiscover("kind-k8x-test");
    expect(d.state).toEqual({ state: "available" });
    expect(d.truncated).toBe(false);
    expect(d.candidates).toEqual([
      { target: { namespace: "monitoring", service: "prometheus-operated", port: "9090" } },
    ]);
  });

  it("returns a fresh copy each call", async () => {
    const a = await prometheusDiscover("kind-k8x-test");
    a.candidates[0].target.namespace = "mutated";
    const b = await prometheusDiscover("kind-k8x-test");
    expect(b.candidates[0].target.namespace).toBe("monitoring");
  });
});

describe("api.podHistory — fixture mode", () => {
  it("is an honest noData state: no series, never zeros", async () => {
    const h = await podHistory("kind-k8x-test", "monitoring/prometheus-operated:9090", REQUEST);
    expect(h.source).toBe("prometheus");
    expect(h.state.state).toBe("unavailable");
    if (h.state.state === "unavailable") {
      expect(h.state.reason).toBe("noData");
      expect(h.state.hint.length).toBeGreaterThan(20);
    }
    expect(h.series).toEqual([]);
    expect(h.metric).toBe("cpuUsage");
    expect(h.window).toBe("1h");
    expect(h.rateWindow).toBe("5m");
  });

  it("memory has no rate window", async () => {
    const h = await podHistory("c", "monitoring/prom:9090", { ...REQUEST, metric: "memoryWorkingSet" });
    expect(h.rateWindow).toBeNull();
  });
});
