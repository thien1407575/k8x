/**
 * CS-06b-2a acceptance tests — `watchPods` maps `includeLabels` (Tauri) and
 * the fixture mode attaches labels only when asked
 * (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §UI adapter).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { waitFor } from "@testing-library/react";
import { MOCK_PODS } from "./mock-data";

const fake = vi.hoisted(() => ({ requests: [] as unknown[] }));

vi.mock("./bindings", () => ({
  commands: {
    resourceWatchPods: async (request: unknown) => {
      fake.requests.push(request);
      return { status: "ok", data: { subscriptionId: `w-${fake.requests.length}` } };
    },
    resourceUnwatch: async () => ({ status: "ok", data: null }),
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
  },
}));

import { watchPods, type WatchBatch } from "./api";

const ARGS = { clusterId: "kind-k8x-test", namespace: "web", allNamespaces: false, allowLarge: false } as const;

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  fake.requests = [];
});

describe("watchPods — includeLabels", () => {
  it("Tauri: sends includeLabels false by default and true when asked", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    await watchPods(ARGS, () => undefined);
    await watchPods({ ...ARGS, includeLabels: true }, () => undefined);
    expect(fake.requests).toEqual([
      {
        clusterId: "kind-k8x-test",
        namespace: "web",
        allNamespaces: false,
        labelSelector: null,
        fieldSelector: null,
        allowLarge: false,
        includeLabels: false,
      },
      {
        clusterId: "kind-k8x-test",
        namespace: "web",
        allNamespaces: false,
        labelSelector: null,
        fieldSelector: null,
        allowLarge: false,
        includeLabels: true,
      },
    ]);
  });

  it("fixture mode: labels only with includeLabels, app = name without its last two segments", async () => {
    const plain: WatchBatch[] = [];
    const labelled: WatchBatch[] = [];
    await watchPods(ARGS, (b) => plain.push(b));
    await watchPods({ ...ARGS, includeLabels: true }, (b) => labelled.push(b));
    await waitFor(() => expect(plain.length + labelled.length).toBe(2));
    for (const d of plain[0].deltas) {
      if (d.op === "upsert") expect("labels" in d).toBe(false);
    }
    const ups = labelled[0].deltas.filter((d) => d.op === "upsert");
    expect(ups).toHaveLength(MOCK_PODS.length);
    for (const d of ups) {
      if (d.op !== "upsert") continue;
      const app = d.row.name.split("-").slice(0, -2).join("-");
      expect(d.labels).toEqual({ items: [{ key: "app", value: app }], truncated: false });
    }
  });
});
