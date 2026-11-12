/**
 * CS-17 acceptance tests — `podUsage` / `podUsageList` adapters in fixture
 * mode (openspec/changes/cs-17-pod-metrics/design.md §UI adapter).
 */
import { describe, expect, it } from "vitest";
import { podUsage, podUsageList } from "./api";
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
