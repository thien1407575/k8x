/**
 * CS-06b-2c-1 acceptance tests — batches buffered while a subset run is
 * opening are bounded by the merged memory cap (cs-06b-2b security review
 * L1; openspec/changes/cs-06b-2c-columns-autocomplete/design.md §Pending
 * buffer).
 */
import { describe, expect, it } from "vitest";
import type { IpcError, PodDelta, WatchBatch } from "./api";
import type { PodRow_Serialize as PodRow } from "./bindings";
import { MOCK_PODS } from "./mock-data";
import { initialLiveState } from "./liveStore";
import {
  EMPTY_PENDING,
  applyMultiBatch,
  bufferPending,
  forceCollapse,
  initialMultiState,
  multiView,
  subscribeMulti,
} from "./liveMulti";

const CLUSTER = "kind-k8x-test";
const FORBIDDEN: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC" };

const row = (name: string, namespace: string): PodRow => ({ ...MOCK_PODS[1], name, namespace });
const upsert = (name: string): PodDelta => ({
  op: "upsert",
  uid: `uid-${name}`,
  resourceVersion: "1",
  createdAt: null,
  row: row(name, "web"),
});
let seq = 0;
const batch = (sub: string, deltas: PodDelta[]): WatchBatch => {
  seq += 1;
  return { clusterId: CLUSTER, subscriptionId: sub, gvr: "v1/pods", seq, deltas, status: null };
};
const rows = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => upsert(`${prefix}${i}`));

describe("bufferPending (L1)", () => {
  it("counts upsert deltas across batches and keeps the batches while under the cap", () => {
    const b1 = batch("w-1", [{ op: "resyncStart" }, ...rows(3, "a")]);
    const b2 = batch("w-2", [...rows(2, "b"), { op: "resyncDone" }]);
    const buf1 = bufferPending(EMPTY_PENDING, b1, 5);
    const buf2 = bufferPending(buf1, b2, 5);
    expect(buf1).toEqual({ batches: [b1], rows: 3, overflow: false });
    expect(buf2).toEqual({ batches: [b1, b2], rows: 5, overflow: false });
    expect(EMPTY_PENDING).toEqual({ batches: [], rows: 0, overflow: false }); // never mutated
  });

  it("over the cap: the stored batches are dropped, the count freezes, later batches are ignored", () => {
    const b1 = batch("w-1", rows(4, "a"));
    const b2 = batch("w-1", rows(2, "b"));
    const b3 = batch("w-2", rows(1, "c"));
    const over = bufferPending(bufferPending(EMPTY_PENDING, b1, 5), b2, 5);
    expect(over).toEqual({ batches: [], rows: 6, overflow: true });
    expect(bufferPending(over, b3, 5)).toBe(over);
  });
});

describe("forceCollapse (L1)", () => {
  it("every part becomes a count-only placeholder with the given warning; late batches are dropped", () => {
    let s = subscribeMulti(initialMultiState(), CLUSTER, [
      { namespace: "web", subscriptionId: "w-1" },
      { namespace: "api", error: FORBIDDEN },
    ]);
    s = applyMultiBatch(s, batch("w-1", [{ op: "resyncStart" }, ...rows(3, "a"), { op: "resyncDone" }]), 1);
    const c = forceCollapse(s, { count: 50_001, limit: 2000 });
    expect(c.collapsed).toEqual({ count: 50_001, limit: 2000 });
    expect(c.parts.map((p) => p.namespace)).toEqual(["web", "api"]);
    expect(c.parts[0].live).toEqual({ ...initialLiveState(), clusterId: CLUSTER, status: { state: "stopped" } });
    expect(c.parts[1].live.status).toEqual({ state: "failed", error: FORBIDDEN });
    expect(multiView(c, { allowLarge: false }).live.status).toEqual({ state: "tooLarge", count: 50_001, limit: 2000 });
    expect(applyMultiBatch(c, batch("w-1", rows(2, "late")), 2)).toBe(c);
    expect(s.collapsed).toBeUndefined(); // input not mutated
  });

  it("an already collapsed state is returned as is", () => {
    const s = subscribeMulti(initialMultiState(), CLUSTER, [{ namespace: "web", subscriptionId: "w-1" }]);
    const c = forceCollapse(s, { count: 9, limit: 5 });
    expect(forceCollapse(c, { count: 99, limit: 5 })).toBe(c);
  });
});
