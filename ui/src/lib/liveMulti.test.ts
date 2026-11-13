/**
 * CS-06b-2a acceptance tests — namespace-subset live store: one CS-06 watch
 * per namespace, merged + de-duplicated, per-namespace error isolation,
 * UXR-10 threshold over the merged set
 * (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §DECISION UXR-12,
 * §liveMulti).
 */
import { describe, expect, it } from "vitest";
import type { IpcError, PodDelta, WatchBatch, WatchStatus } from "./api";
import type { PodRow_Serialize as PodRow } from "./bindings";
import { MOCK_PODS } from "./mock-data";
import { rowsOf } from "./liveStore";
import {
  MERGED_HARD_MAX_ROWS,
  MERGED_LARGE_LIST_THRESHOLD,
  applyMultiBatch,
  initialMultiState,
  multiView,
  subscribeMulti,
  type MultiLiveState,
} from "./liveMulti";

const CLUSTER = "kind-k8x-test";
const FORBIDDEN: IpcError = {
  kind: "k8s",
  code: 403,
  reason: "Forbidden",
  hint: "check RBAC: your user needs `watch` on `pods` in `secret-ns`",
};
const CAP: IpcError = { kind: "invalid", message: "too many live subscriptions for this cluster (max 8)" };

function row(name: string, namespace: string): PodRow {
  return { ...MOCK_PODS[1], name, namespace };
}

function upsert(uid: string, r: PodRow): PodDelta {
  return { op: "upsert", uid, resourceVersion: "1", createdAt: null, row: r };
}

const seqs = new Map<string, number>();
function batch(subscriptionId: string, deltas: PodDelta[], status: WatchStatus | null = null, clusterId = CLUSTER): WatchBatch {
  const seq = (seqs.get(subscriptionId) ?? 0) + 1;
  seqs.set(subscriptionId, seq);
  return { clusterId, subscriptionId, gvr: "v1/pods", seq, deltas, status };
}

/** Full resync of `names` in `namespace` on `sub`. */
function sync(s: MultiLiveState, sub: string, namespace: string, names: string[], now = 1_000): MultiLiveState {
  return applyMultiBatch(
    s,
    batch(
      sub,
      [{ op: "resyncStart" }, ...names.map((n) => upsert(`uid-${namespace}-${n}`, row(n, namespace))), { op: "resyncDone" }],
      { state: "live" },
    ),
    now,
  );
}

function opened(...ns: string[]): MultiLiveState {
  seqs.clear();
  return subscribeMulti(
    initialMultiState(),
    CLUSTER,
    ns.map((namespace, i) => ({ namespace, subscriptionId: `w-${i + 1}` })),
  );
}

const view = (s: MultiLiveState, allowLarge = false, threshold?: number) =>
  multiView(s, threshold === undefined ? { allowLarge } : { allowLarge, threshold });
const merged = (s: MultiLiveState) => rowsOf(view(s).live).map((e) => `${e.row.namespace}/${e.row.name}`);

describe("liveMulti — subscribe and route", () => {
  it("one syncing part per namespace, in order; nothing merged before a resync", () => {
    const s = opened("web", "api");
    expect(s.clusterId).toBe(CLUSTER);
    expect(s.parts.map((p) => [p.namespace, p.live.subscriptionId, p.live.status.state])).toEqual([
      ["web", "w-1", "syncing"],
      ["api", "w-2", "syncing"],
    ]);
    const v = view(s);
    expect(v.live.status).toEqual({ state: "syncing" });
    expect(v.live.synced).toBe(false);
    expect(v.live.rows.size).toBe(0);
    expect(v.failures).toEqual([]);
  });

  it("routes each batch to its own part and merges sorted by (namespace, name)", () => {
    let s = opened("web", "api");
    s = sync(s, "w-1", "web", ["b", "a"]);
    expect(view(s).live.status).toEqual({ state: "syncing" }); // api still syncing
    expect(view(s).live.synced).toBe(false);
    s = sync(s, "w-2", "api", ["z"], 2_000);
    const v = view(s);
    expect(v.live.status).toEqual({ state: "live" });
    expect(v.live.synced).toBe(true);
    expect(v.live.lastUpdate).toBe(2_000);
    expect(v.live.subscriptionId).toBeNull();
    expect(v.live.staging).toBeNull();
    expect(merged(s)).toEqual(["api/z", "web/a", "web/b"]);
  });

  it("ignores batches of an unknown subscription or another cluster (same reference)", () => {
    const s = sync(opened("web", "api"), "w-1", "web", ["a"]);
    expect(applyMultiBatch(s, batch("w-9", [{ op: "resyncStart" }]), 1)).toBe(s);
    expect(applyMultiBatch(s, batch("w-1", [{ op: "resyncStart" }], null, "other"), 1)).toBe(s);
  });

  it("de-duplicates rows by uid across parts (first part wins)", () => {
    let s = opened("web", "api");
    s = applyMultiBatch(s, batch("w-1", [{ op: "resyncStart" }, upsert("dup", row("p", "web")), { op: "resyncDone" }], { state: "live" }), 1);
    s = applyMultiBatch(s, batch("w-2", [{ op: "resyncStart" }, upsert("dup", row("p", "api")), { op: "resyncDone" }], { state: "live" }), 1);
    expect(merged(s)).toEqual(["web/p"]);
  });

  it("a resubscribe on the same cluster keeps each namespace's rows until its new resync", () => {
    let s = sync(sync(opened("web", "api"), "w-1", "web", ["a"]), "w-2", "api", ["b"]);
    s = subscribeMulti(s, CLUSTER, [
      { namespace: "api", subscriptionId: "w-3" },
      { namespace: "jobs", subscriptionId: "w-4" },
    ]);
    expect(s.parts.map((p) => p.namespace)).toEqual(["api", "jobs"]);
    expect(merged(s)).toEqual(["api/b"]); // web dropped (not requested), api kept stale
    expect(view(s).live.status).toEqual({ state: "syncing" });
    // another cluster → nothing kept
    const other = subscribeMulti(s, "other-cluster", [{ namespace: "api", subscriptionId: "w-5" }]);
    expect(view(other).live.rows.size).toBe(0);
  });
});

describe("liveMulti — per-namespace error isolation", () => {
  it("a 403 in one namespace never breaks the others", () => {
    let s = opened("web", "secret-ns", "api");
    s = sync(s, "w-1", "web", ["a"]);
    s = applyMultiBatch(s, batch("w-2", [], { state: "failed", error: FORBIDDEN }), 1);
    s = sync(s, "w-3", "api", ["b"]);
    const v = view(s);
    expect(v.failures).toEqual([{ namespace: "secret-ns", error: FORBIDDEN }]);
    expect(v.live.status).toEqual({ state: "live" });
    expect(v.live.synced).toBe(true);
    expect(merged(s)).toEqual(["api/b", "web/a"]);
  });

  it("a namespace whose watch was rejected synchronously (cap) is a failed part", () => {
    seqs.clear();
    let s = subscribeMulti(initialMultiState(), CLUSTER, [
      { namespace: "web", subscriptionId: "w-1" },
      { namespace: "api", error: CAP },
    ]);
    expect(s.parts[1].live.subscriptionId).toBeNull();
    s = sync(s, "w-1", "web", ["a"]);
    const v = view(s);
    expect(v.failures).toEqual([{ namespace: "api", error: CAP }]);
    expect(v.live.status).toEqual({ state: "live" });
    expect(merged(s)).toEqual(["web/a"]);
  });

  it("rows of a namespace that fails later are dropped from the merge", () => {
    let s = sync(sync(opened("web", "api"), "w-1", "web", ["a"]), "w-2", "api", ["b"]);
    s = applyMultiBatch(s, batch("w-2", [], { state: "failed", error: FORBIDDEN }), 5);
    expect(merged(s)).toEqual(["web/a"]);
    expect(view(s).failures.map((f) => f.namespace)).toEqual(["api"]);
  });

  it("every namespace failed → the first failure is the view status", () => {
    let s = opened("a", "b");
    s = applyMultiBatch(s, batch("w-1", [], { state: "failed", error: FORBIDDEN }), 1);
    s = applyMultiBatch(s, batch("w-2", [], { state: "failed", error: CAP }), 1);
    const v = view(s);
    expect(v.live.status).toEqual({ state: "failed", error: FORBIDDEN });
    expect(v.live.synced).toBe(false);
    expect(v.failures).toHaveLength(2);
  });

  it("aggregates reconnecting with the max attempt", () => {
    let s = sync(sync(opened("a", "b"), "w-1", "a", ["x"]), "w-2", "b", ["y"]);
    s = applyMultiBatch(s, batch("w-1", [], { state: "reconnecting", attempt: 2 }), 1);
    s = applyMultiBatch(s, batch("w-2", [], { state: "reconnecting", attempt: 5 }), 1);
    expect(view(s).live.status).toEqual({ state: "reconnecting", attempt: 5 });
  });
});

describe("liveMulti — UXR-10 over the merged set", () => {
  it("defaults mirror Rust", () => {
    expect(MERGED_LARGE_LIST_THRESHOLD).toBe(2000);
    expect(MERGED_HARD_MAX_ROWS).toBe(50_000);
  });

  it("merged rows above the threshold → tooLarge (each part alone is below it)", () => {
    let s = opened("a", "b");
    s = sync(s, "w-1", "a", ["p1", "p2"]);
    s = sync(s, "w-2", "b", ["p3", "p4"]);
    expect(view(s, false, 4).live.status).toEqual({ state: "live" }); // equal = within
    s = applyMultiBatch(s, batch("w-2", [upsert("uid-b-p5", row("p5", "b"))]), 2);
    expect(view(s, false, 4).live.status).toEqual({ state: "tooLarge", count: 5, limit: 4 });
    // "Load anyway" lifts the threshold (hard cap still applies)
    expect(view(s, true, 4).live.status).toEqual({ state: "live" });
  });

  it("a part that tripped Rust's gate makes the view tooLarge with a merged count", () => {
    let s = sync(opened("a", "b"), "w-1", "a", ["p1", "p2", "p3"]);
    s = applyMultiBatch(s, batch("w-2", [], { state: "tooLarge", count: 2500, limit: 2000 }), 1);
    expect(view(s).live.status).toEqual({ state: "tooLarge", count: 2503, limit: 2000 });
    expect(view(s, true).live.status).toEqual({
      state: "tooLarge",
      count: 2503,
      limit: MERGED_HARD_MAX_ROWS,
    });
  });
});
