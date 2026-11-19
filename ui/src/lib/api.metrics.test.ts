/**
 * CS-17 acceptance tests — `podUsage` / `podUsageList` adapters in fixture
 * mode (openspec/changes/cs-17-pod-metrics/design.md §UI adapter).
 * CS-29-2 adds the `nodeUsageList` describe block at the bottom (same file,
 * mirroring `podUsageList`; openspec/changes/cs-29-metrics/tasks.md 29-2).
 */
import { describe, expect, it } from "vitest";
import { nodeUsageList, podUsage, podUsageList } from "./api";
import { EMPTY_FIGURES, MOCK_METRICS_HINT, MOCK_POD_USAGE } from "./metrics/fixtures";

const AVAILABLE_POD = "checkout-api-6b8d7f5c9-q8f2j";

describe("api.podUsage — fixture mode", () => {
  it("returns a deep copy of the fixture", async () => {
    const a = await podUsage("kind-k8x-test", "checkout", AVAILABLE_POD);
    expect(a).toEqual(MOCK_POD_USAGE[AVAILABLE_POD]);
    a.containers[0].figures.usage.cpuMillis = 999_999;
    const b = await podUsage("kind-k8x-test", "checkout", AVAILABLE_POD);
    expect(b.containers[0].figures.usage.cpuMillis).toBe(125);
    expect(MOCK_POD_USAGE[AVAILABLE_POD].containers[0].figures.usage.cpuMillis).toBe(125);
  });

  it("answers a known pod without fixture as metrics-unavailable, never zero", async () => {
    const u = await podUsage("kind-k8x-test", "checkout", "payments-6c7d8f9b-xk2l4");
    expect(u).toEqual({
      namespace: "checkout",
      name: "payments-6c7d8f9b-xk2l4",
      source: "metricsServer",
      sample: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
      containers: [{ name: "app", role: "main", figures: EMPTY_FIGURES }],
      total: EMPTY_FIGURES,
      truncated: false,
    });
  });

  it("rejects an unknown pod (or prototype key) with a typed 404", async () => {
    await expect(podUsage("kind-k8x-test", "checkout", "no-such-pod")).rejects.toMatchObject({
      kind: "k8s",
      code: 404,
      reason: "NotFound",
    });
    await expect(podUsage("kind-k8x-test", "checkout", "constructor")).rejects.toMatchObject({ kind: "k8s", code: 404 });
  });
});

describe("api.podUsageList — fixture mode", () => {
  it("lists one summary per fixture pod of the namespace", async () => {
    const list = await podUsageList({
      clusterId: "kind-k8x-test",
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: null,
    });
    expect(list.source).toBe("metricsServer");
    expect(list.state).toEqual({ state: "available" });
    expect(list.truncated).toBe(false);
    expect(list.items.map((i) => i.name)).toEqual(Object.keys(MOCK_POD_USAGE));
    expect(list.items[0]).toEqual({
      namespace: "checkout",
      name: AVAILABLE_POD,
      usage: MOCK_POD_USAGE[AVAILABLE_POD].total.usage,
      sample: MOCK_POD_USAGE[AVAILABLE_POD].sample,
    });
  });

  it("filters by namespace unless all namespaces", async () => {
    const other = await podUsageList({
      clusterId: "kind-k8x-test",
      namespace: "payments",
      allNamespaces: false,
      labelSelector: null,
    });
    expect(other.items).toEqual([]);
    const all = await podUsageList({ clusterId: "kind-k8x-test", namespace: null, allNamespaces: true, labelSelector: null });
    expect(all.items).toHaveLength(Object.keys(MOCK_POD_USAGE).length);
  });

  it("models a cluster without metrics-server as an unavailable state, not an error", async () => {
    const list = await podUsageList({
      clusterId: "prod-eu-west",
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: null,
    });
    expect(list).toEqual({
      source: "metricsServer",
      state: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
      items: [],
      truncated: false,
    });
  });
});

// ---------------------------------------------------------------------------
// CS-29-2 — nodeUsageList (mirrors podUsageList; fixture mode). The mock
// fixture nodes are the two pinned `v1/nodes` rows of discovery/fixtures.ts
// (`node-eu-1a-1`, `node-eu-1a-2`); fake numbers only, no real cluster data.
// ---------------------------------------------------------------------------

describe("api.nodeUsageList — fixture mode", () => {
  it("lists one summary per fixture node with source, allocatable and sample", async () => {
    const list = await nodeUsageList("kind-k8x-test");
    expect(list.source).toBe("metricsServer");
    expect(list.state).toEqual({ state: "available" });
    expect(list.truncated).toBe(false);
    expect(list.items.map((i) => i.name)).toEqual(["node-eu-1a-1", "node-eu-1a-2"]);
    expect(list.items[0]).toEqual({
      name: "node-eu-1a-1",
      usage: { cpuMillis: 1500, memoryBytes: 2147483648 },
      allocatable: { cpuMillis: 2000, memoryBytes: 8589934592 },
      pctOfAllocatable: { cpu: 75, memory: 25 },
      sample: { state: "available", timestamp: "2026-11-12T09:59:48Z", windowSecs: 20, ageSecs: 10 },
    });
  });

  it("returns deep copies so callers cannot touch the fixture", async () => {
    const a = await nodeUsageList("kind-k8x-test");
    a.items[0].usage.cpuMillis = 999_999;
    const b = await nodeUsageList("kind-k8x-test");
    expect(b.items[0].usage.cpuMillis).toBe(1500);
  });

  it("keeps a missing quantity null, never zero (UXR-30 #6)", async () => {
    const list = await nodeUsageList("kind-k8x-test");
    const second = list.items[1];
    expect(second.usage.cpuMillis).toBe(300);
    expect(second.usage.memoryBytes).toBeNull();
    expect(second.pctOfAllocatable).toEqual({ cpu: 15, memory: null });
    expect(second.allocatable.memoryBytes).toBe(8589934592);
  });

  it("models a cluster without metrics-server as an unavailable state, not an error", async () => {
    const list = await nodeUsageList("prod-eu-west");
    expect(list).toEqual({
      source: "metricsServer",
      state: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
      items: [],
      truncated: false,
    });
  });
});
