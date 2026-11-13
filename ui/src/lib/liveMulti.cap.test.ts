/**
 * CS-06b-2b acceptance tests — security review cs-06b-2a MEDIUM (Q9): the
 * merged hard cap counts STAGED rows, the UX threshold counts the projected
 * (next) snapshot, and a merged tooLarge collapses every part to a count-only
 * placeholder (openspec/changes/cs-06b-2b-columns-views/design.md §Merged cap).
 */
import { describe, expect, it } from "vitest";
import type { IpcError, PodDelta, WatchBatch, WatchStatus } from "./api";
import type { PodRow_Serialize as PodRow } from "./bindings";
import { MOCK_PODS } from "./mock-data";
import { initialLiveState } from "./liveStore";
import {
  applyMultiBatch,
  collapseMulti,
  initialMultiState,
  multiView,
  partLoad,
  subscribeMulti,
  type MultiLiveState,
  type MultiViewOptions,
} from "./liveMulti";

const CLUSTER = "kind-k8x-test";
const FORBIDDEN: IpcError = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC" };

const row = (name: string, namespace: string): PodRow => ({ ...MOCK_PODS[1], name, namespace });
const upsert = (namespace: string, name: string): PodDelta => ({
  op: "upsert",
  uid: `uid-${namespace}-${name}`,
  resourceVersion: "1",
  createdAt: null,
  row: row(name, namespace),
});

const seqs = new Map<string, number>();
function batch(subscriptionId: string, deltas: PodDelta[], status: WatchStatus | null = null): WatchBatch {
  const seq = (seqs.get(subscriptionId) ?? 0) + 1;
  seqs.set(subscriptionId, seq);
  return { clusterId: CLUSTER, subscriptionId, gvr: "v1/pods", seq, deltas, status };
}

const names = (namespace: string, n: number, prefix = "p") =>
  Array.from({ length: n }, (_, i) => upsert(namespace, `${prefix}${i}`));

/** Full resync of `n` rows. */
function sync(s: MultiLiveState, sub: string, namespace: string, n: number): MultiLiveState {
  return applyMultiBatch(
    s,
    batch(sub, [{ op: "resyncStart" }, ...names(namespace, n), { op: "resyncDone" }], { state: "live" }),
    1_000,
  );
}

/** Open a resync and stage `n` rows WITHOUT committing it. */
function stage(s: MultiLiveState, sub: string, namespace: string, n: number, prefix = "s"): MultiLiveState {
  return applyMultiBatch(s, batch(sub, [{ op: "resyncStart" }, ...names(namespace, n, prefix)]), 1_000);
}

function opened(...ns: string[]): MultiLiveState {
  seqs.clear();
  return subscribeMulti(
    initialMultiState(),
    CLUSTER,
    ns.map((namespace, i) => ({ namespace, subscriptionId: `w-${i + 1}` })),
  );
}

const status = (s: MultiLiveState, opts: MultiViewOptions) => multiView(s, opts).live.status;

describe("partLoad", () => {
  it("counts committed rows plus the open staging set", () => {
    let s = sync(opened("a"), "w-1", "a", 3);
    expect(partLoad(s.parts[0].live)).toBe(3);
    s = stage(s, "w-1", "a", 2);
    expect(partLoad(s.parts[0].live)).toBe(5);
    expect(partLoad(initialLiveState())).toBe(0);
  });
});

describe("merged caps count staged rows (security review Q9)", () => {
  it("hard cap: staged rows count — even after Load anyway, before any resyncDone", () => {
    let s = opened("a", "b");
    s = stage(s, "w-1", "a", 3);
    s = stage(s, "w-2", "b", 3);
    expect(status(s, { allowLarge: true, hardMax: 6 })).toEqual({ state: "syncing" }); // equal = within
    s = applyMultiBatch(s, batch("w-2", [upsert("b", "extra")]), 2_000);
    expect(status(s, { allowLarge: true, hardMax: 6 })).toEqual({ state: "tooLarge", count: 7, limit: 6 });
  });

  it("hard cap: stale committed rows + new staging of a resubscribe both count (memory bound)", () => {
    let s = sync(sync(opened("a", "b"), "w-1", "a", 3), "w-2", "b", 2);
    s = subscribeMulti(s, CLUSTER, [
      { namespace: "a", subscriptionId: "w-3" },
      { namespace: "b", subscriptionId: "w-4" },
    ]);
    s = stage(s, "w-3", "a", 3);
    expect(status(s, { allowLarge: true, hardMax: 7 })).toEqual({ state: "tooLarge", count: 8, limit: 7 });
  });

  it("UX threshold: the first sync's staging counts (trips before resyncDone)", () => {
    let s = opened("a", "b");
    s = sync(s, "w-1", "a", 2);
    s = stage(s, "w-2", "b", 3);
    expect(status(s, { allowLarge: false, threshold: 4 })).toEqual({ state: "tooLarge", count: 5, limit: 4 });
  });

  it("UX threshold: a resubscribe never double-counts stale rows next to the new staging", () => {
    let s = sync(sync(opened("a", "b"), "w-1", "a", 3), "w-2", "b", 3);
    expect(status(s, { allowLarge: false, threshold: 6 })).toEqual({ state: "live" });
    // e.g. `-L` toggled: same namespaces, new subscriptions, same 6 pods re-staged
    s = subscribeMulti(s, CLUSTER, [
      { namespace: "a", subscriptionId: "w-3" },
      { namespace: "b", subscriptionId: "w-4" },
    ]);
    s = stage(s, "w-3", "a", 3);
    s = stage(s, "w-4", "b", 3);
    expect(status(s, { allowLarge: false, threshold: 6 })).toEqual({ state: "syncing" });
  });

  it("rule 1 (a part tripped Rust's gate) adds the other parts' staged rows", () => {
    let s = opened("a", "b");
    s = stage(s, "w-1", "a", 4);
    s = applyMultiBatch(s, batch("w-2", [], { state: "tooLarge", count: 2500, limit: 2000 }), 1);
    expect(status(s, { allowLarge: false })).toEqual({ state: "tooLarge", count: 2504, limit: 2000 });
    expect(status(s, { allowLarge: true, hardMax: 9000 })).toEqual({
      state: "tooLarge",
      count: 2504,
      limit: 9000,
    });
  });
});

describe("collapseMulti — count-only placeholders after a merged tooLarge", () => {
  it("returns the same reference while the view is not tooLarge", () => {
    const s = sync(sync(opened("a", "b"), "w-1", "a", 2), "w-2", "b", 2);
    expect(collapseMulti(s, { allowLarge: false, threshold: 4 })).toBe(s);
  });

  it("drops every part's rows and staging, keeps the warning count and the failures", () => {
    let s = opened("a", "b", "c");
    s = sync(s, "w-1", "a", 3);
    s = stage(s, "w-2", "b", 4);
    s = applyMultiBatch(s, batch("w-3", [], { state: "failed", error: FORBIDDEN }), 1);
    const opts = { allowLarge: false, threshold: 5 };
    const before = multiView(s, opts);
    expect(before.live.status).toEqual({ state: "tooLarge", count: 7, limit: 5 });

    const c = collapseMulti(s, opts);
    expect(c.collapsed).toEqual({ count: 7, limit: 5 });
    expect(c.clusterId).toBe(CLUSTER);
    expect(c.parts.map((p) => p.namespace)).toEqual(["a", "b", "c"]);
    for (const p of c.parts) {
      expect(p.live.rows.size, p.namespace).toBe(0);
      expect(p.live.staging, p.namespace).toBeNull();
      expect(p.live.subscriptionId, p.namespace).toBeNull();
      expect(p.live.clusterId, p.namespace).toBe(CLUSTER);
    }
    expect(c.parts[0].live.status).toEqual({ state: "stopped" });
    expect(c.parts[2].live.status).toEqual({ state: "failed", error: FORBIDDEN });

    const after = multiView(c, opts);
    expect(after.live.status).toEqual(before.live.status);
    expect(after.live.rows.size).toBe(0);
    expect(after.live.synced).toBe(false);
    expect(after.failures).toEqual(before.failures);
    // the frozen warning does not depend on the options any more
    expect(multiView(c, { allowLarge: true }).live.status).toEqual({ state: "tooLarge", count: 7, limit: 5 });
    // idempotent
    expect(collapseMulti(c, opts)).toBe(c);
  });

  it("late batches of the closed watches are dropped (same reference)", () => {
    let s = sync(sync(opened("a", "b"), "w-1", "a", 3), "w-2", "b", 3);
    const c = collapseMulti(s, { allowLarge: false, threshold: 5 });
    expect(c.collapsed).toBeDefined();
    s = applyMultiBatch(c, batch("w-1", [upsert("a", "late")]), 5_000);
    expect(s).toBe(c);
    s = applyMultiBatch(c, batch("w-2", [{ op: "resyncStart" }, ...names("b", 50)]), 5_000);
    expect(s).toBe(c);
  });

  it("a new run (subscribeMulti) clears the collapse; nothing stale is kept", () => {
    const c = collapseMulti(sync(sync(opened("a", "b"), "w-1", "a", 3), "w-2", "b", 3), {
      allowLarge: false,
      threshold: 5,
    });
    const next = subscribeMulti(c, CLUSTER, [
      { namespace: "a", subscriptionId: "w-3" },
      { namespace: "b", subscriptionId: "w-4" },
    ]);
    expect(Object.hasOwn(next, "collapsed")).toBe(false);
    expect(multiView(next, { allowLarge: true }).live.status).toEqual({ state: "syncing" });
    expect(multiView(next, { allowLarge: true }).live.rows.size).toBe(0);
  });
});
