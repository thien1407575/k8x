/**
 * CS-06 acceptance tests — `watchPods` adapter in mock/fixture mode
 * (openspec/changes/cs-06-live-table/design.md §UI adapter).
 */
import { describe, expect, it } from "vitest";
import { waitFor } from "@testing-library/react";
import { watchPods, type WatchBatch } from "./api";
import { MOCK_PODS } from "./mock-data";

const ARGS = { clusterId: "kind-k8x-test", allNamespaces: false, allowLarge: false } as const;

describe("watchPods — fixture (mock) mode", () => {
  it("delivers one resync batch with every fixture pod, then live", async () => {
    const batches: WatchBatch[] = [];
    const sub = await watchPods(ARGS, (b) => batches.push(b));
    expect(sub.subscriptionId).toMatch(/^mock-/);
    await waitFor(() => expect(batches).toHaveLength(1));
    const [b] = batches;
    expect(b.clusterId).toBe("kind-k8x-test");
    expect(b.subscriptionId).toBe(sub.subscriptionId);
    expect(b.gvr).toBe("v1/pods");
    expect(b.seq).toBe(1);
    expect(b.status).toEqual({ state: "live" });
    expect(b.deltas[0]).toEqual({ op: "resyncStart" });
    expect(b.deltas[b.deltas.length - 1]).toEqual({ op: "resyncDone" });
    const upserts = b.deltas.filter((d) => d.op === "upsert");
    expect(upserts).toHaveLength(MOCK_PODS.length);
    for (const d of upserts) {
      if (d.op !== "upsert") continue;
      expect(d.uid).toBe(`mock-${d.row.name}`);
      expect(d.createdAt).toBeNull();
    }
  });

  it("each subscription gets a distinct id; unwatch stops delivery and is idempotent", async () => {
    const seen: WatchBatch[] = [];
    const a = await watchPods(ARGS, (b) => seen.push(b));
    await a.unwatch();
    await a.unwatch();
    const b = await watchPods(ARGS, () => undefined);
    expect(b.subscriptionId).not.toBe(a.subscriptionId);
    await new Promise((r) => setTimeout(r, 20));
    expect(seen.filter((x) => x.subscriptionId === a.subscriptionId)).toHaveLength(0);
    await b.unwatch();
  });
});
