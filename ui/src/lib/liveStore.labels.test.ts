/**
 * CS-06b-2a acceptance tests — the CS-06 live store carries opt-in labels
 * additively (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §liveStore).
 */
import { describe, expect, it } from "vitest";
import type { PodDelta, WatchBatch } from "./api";
import type { PodLabels, PodRow_Serialize as PodRow } from "./bindings";
import { MOCK_PODS } from "./mock-data";
import { applyBatch, initialLiveState, rowsOf, subscribe } from "./liveStore";

const CLUSTER = "kind-k8x-test";
const ROW: PodRow = { ...MOCK_PODS[1] };
const LABELS: PodLabels = { items: [{ key: "app", value: "checkout" }], truncated: false };

function apply(deltas: PodDelta[]) {
  const batch: WatchBatch = { clusterId: CLUSTER, subscriptionId: "w-1", gvr: "v1/pods", seq: 1, deltas, status: null };
  return rowsOf(applyBatch(subscribe(initialLiveState(), CLUSTER, "w-1"), batch, 1_000));
}

describe("liveStore — labels (CS-06b-2a)", () => {
  it("an upsert with labels stores them on the entry", () => {
    const [entry] = apply([{ op: "upsert", uid: "u1", resourceVersion: "1", createdAt: null, row: ROW, labels: LABELS }]);
    expect(entry.labels).toEqual(LABELS);
  });

  it("an upsert without labels yields an entry without the key (CS-06 shape)", () => {
    const [entry] = apply([{ op: "upsert", uid: "u1", resourceVersion: "1", createdAt: null, row: ROW }]);
    expect("labels" in entry).toBe(false);
    expect(entry).toEqual({ uid: "u1", resourceVersion: "1", createdAt: null, row: ROW, receivedAt: 1_000 });
  });
});
