/**
 * CS-06 acceptance tests — live pods store (reducer over `watch-batch`)
 * (openspec/changes/cs-06-live-table/design.md §UI live store).
 */
import { describe, expect, it } from "vitest";
import type { PodDelta, WatchBatch, WatchStatus } from "./api";
import type { PodRow_Serialize as PodRow } from "./bindings";
import { MOCK_PODS } from "./mock-data";
import { applyBatch, initialLiveState, liveAgeSecs, rowsOf, subscribe, type LiveState } from "./liveStore";

const CLUSTER = "kind-k8x-test";
const SUB = "w-1";

function row(name: string, status = "Running", namespace = "checkout"): PodRow {
  return { ...MOCK_PODS[1], name, status, namespace };
}

function upsert(uid: string, r: PodRow, rv = "1", createdAt: string | null = null): PodDelta {
  return { op: "upsert", uid, resourceVersion: rv, createdAt, row: r };
}

let seq = 0;
function batch(deltas: PodDelta[], status: WatchStatus | null = null, over: Partial<WatchBatch> = {}): WatchBatch {
  seq += 1;
  return { clusterId: CLUSTER, subscriptionId: SUB, gvr: "v1/pods", seq, deltas, status, ...over };
}

function synced(names: string[]): LiveState {
  seq = 0;
  let s = subscribe(initialLiveState(), CLUSTER, SUB);
  s = applyBatch(
    s,
    batch(
      [{ op: "resyncStart" }, ...names.map((n) => upsert(`uid-${n}`, row(n))), { op: "resyncDone" }],
      { state: "live" },
    ),
    1_000,
  );
  return s;
}

const names = (s: LiveState) => rowsOf(s).map((e) => e.row.name);

describe("liveStore", () => {
  it("initial sync commits rows on resyncDone, sorted by namespace/name", () => {
    seq = 0;
    let s = subscribe(initialLiveState(), CLUSTER, SUB);
    s = applyBatch(s, batch([{ op: "resyncStart" }, upsert("u-b", row("b")), upsert("u-a", row("a"))], { state: "syncing" }), 1);
    expect(s.synced).toBe(false);
    expect(rowsOf(s)).toEqual([]);
    s = applyBatch(s, batch([upsert("u-c", row("c", "Running", "aaa")), { op: "resyncDone" }], { state: "live" }), 2);
    expect(s.synced).toBe(true);
    expect(s.status).toEqual({ state: "live" });
    expect(names(s)).toEqual(["c", "a", "b"]);
    expect(s.lastUpdate).toBe(2);
  });

  it("live upserts patch by uid and deletes remove", () => {
    let s = synced(["a", "b"]);
    s = applyBatch(s, batch([upsert("uid-a", row("a", "CrashLoopBackOff"), "2")]), 5);
    expect(rowsOf(s).find((e) => e.uid === "uid-a")?.row.status).toBe("CrashLoopBackOff");
    s = applyBatch(s, batch([{ op: "delete", uid: "uid-b" }]), 6);
    expect(names(s)).toEqual(["a"]);
    s = applyBatch(s, batch([{ op: "delete", uid: "never-seen" }]), 7);
    expect(names(s)).toEqual(["a"]);
  });

  it("relist swaps the whole set: rows gone during a 410 disappear", () => {
    let s = synced(["a", "b", "c"]);
    s = applyBatch(s, batch([{ op: "resyncStart" }, upsert("uid-a", row("a"))]), 10);
    expect(names(s)).toEqual(["a", "b", "c"]); // old rows stay visible mid-resync
    s = applyBatch(s, batch([upsert("uid-d", row("d")), { op: "resyncDone" }]), 11);
    expect(names(s)).toEqual(["a", "d"]);
  });

  it("ignores batches for another cluster, another subscription, or stale seq", () => {
    const s = synced(["a"]);
    const foreign = applyBatch(s, batch([upsert("x", row("x"))], null, { clusterId: "prod" }), 20);
    expect(names(foreign)).toEqual(["a"]);
    const otherSub = applyBatch(s, batch([upsert("x", row("x"))], null, { subscriptionId: "w-0" }), 20);
    expect(names(otherSub)).toEqual(["a"]);
    const stale = applyBatch(s, { ...batch([upsert("x", row("x"))]), seq: 1 }, 20);
    expect(names(stale)).toEqual(["a"]);
  });

  it("status-only batches update status and keep rows (reconnecting → stale)", () => {
    let s = synced(["a"]);
    s = applyBatch(s, batch([], { state: "reconnecting", attempt: 2 }), 30);
    expect(s.status).toEqual({ state: "reconnecting", attempt: 2 });
    expect(names(s)).toEqual(["a"]);
  });

  it("resubscribing on the same cluster keeps rows until the new sync completes", () => {
    let s = synced(["a", "b"]);
    s = subscribe(s, CLUSTER, "w-2");
    expect(s.synced).toBe(false);
    expect(names(s)).toEqual(["a", "b"]);
    // Batches of the old subscription are now ignored.
    s = applyBatch(s, batch([upsert("uid-z", row("z"))]), 40);
    expect(names(s)).toEqual(["a", "b"]);
    s = applyBatch(
      s,
      batch([{ op: "resyncStart" }, upsert("uid-b", row("b")), { op: "resyncDone" }], { state: "live" }, {
        subscriptionId: "w-2",
        seq: 1,
      }),
      41,
    );
    expect(names(s)).toEqual(["b"]);
    expect(s.synced).toBe(true);
  });

  it("subscribing to another cluster clears rows (UXR-1)", () => {
    const s = subscribe(synced(["a"]), "prod-eu-west", "w-3");
    expect(rowsOf(s)).toEqual([]);
    expect(s.clusterId).toBe("prod-eu-west");
  });

  it("never mutates the previous state", () => {
    const s = synced(["a"]);
    const before = names(s);
    applyBatch(s, batch([{ op: "delete", uid: "uid-a" }]), 50);
    expect(names(s)).toEqual(before);
  });

  it("liveAgeSecs prefers createdAt, falls back to ageSecs + elapsed", () => {
    const created = Date.parse("2026-11-10T11:00:00Z");
    const withTs = { uid: "u", resourceVersion: "1", createdAt: "2026-11-10T11:00:00Z", row: row("a"), receivedAt: 0 };
    expect(liveAgeSecs(withTs, created + 90_000)).toBe(90);
    const noTs = { ...withTs, createdAt: null, row: { ...row("a"), ageSecs: 100 }, receivedAt: 5_000 };
    expect(liveAgeSecs(noTs, 15_000)).toBe(110);
    const none = { ...noTs, row: { ...row("a"), ageSecs: null } };
    expect(liveAgeSecs(none, 15_000)).toBeNull();
  });
});
