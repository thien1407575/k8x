/** CS-35 S8 acceptance: bulk reuses the per-object prepare/execute flow. RED until 35-8. */
import { describe, expect, it, vi } from "vitest";
import { bulkKindsFor, bulkPhrase, runBulk, type BulkItem, type BulkOps } from "./bulk";
import type { MutationAction, MutationDone, MutationPlan, ResourceRef } from "./mutation";

const ref = (group: string, resource: string, ns: string | null, name: string): ResourceRef => ({
  group,
  version: "v1",
  resource,
  namespace: ns,
  name,
});
const dep = (n: string) => ref("apps", "deployments", "ns", n);
const pod = (n: string) => ref("", "pods", "ns", n);
const node = (n: string) => ref("", "nodes", null, n);

function fakeOps(failOn: string[] = []) {
  const log: string[] = [];
  let live = 0;
  let maxLive = 0;
  const ops: BulkOps = {
    prepare: vi.fn(async (a) => {
      live += 1;
      maxLive = Math.max(maxLive, live);
      log.push(`prepare:${a.target.name}:${a.action.type}`);
      if (failOn.includes(a.target.name)) {
        live -= 1;
        throw { kind: "forbidden", message: "nope" };
      }
      return { confirmId: `t-${a.target.name}` } as unknown as MutationPlan;
    }),
    execute: vi.fn(async (a) => {
      log.push(`execute:${a.confirmId}`);
      live -= 1;
      return { action: { type: "delete" } as MutationAction, namespace: "ns", name: a.confirmId } as MutationDone;
    }),
  };
  return { ops, log, maxLive: () => maxLive };
}

describe("bulkKindsFor", () => {
  it("offers delete for namespaced objects, restart for workloads, cordon for nodes", () => {
    expect(bulkKindsFor([dep("a"), dep("b")])).toEqual(["delete", "restart"]);
    expect(bulkKindsFor([pod("a")])).toEqual(["delete"]);
    expect(bulkKindsFor([node("n1"), node("n2")])).toEqual(["cordon"]);
  });
  it("a mixed selection only offers what every item supports", () => {
    expect(bulkKindsFor([dep("a"), pod("b")])).toEqual(["delete"]);
    expect(bulkKindsFor([dep("a"), node("n")])).toEqual([]);
    expect(bulkKindsFor([])).toEqual([]);
  });
  it("never offers bulk scale or force delete", () => {
    expect(bulkKindsFor([dep("a")])).not.toContain("scale");
    expect(bulkKindsFor([pod("a")])).not.toContain("forceDelete");
  });
});

describe("bulkPhrase", () => {
  it("delete: required above the threshold, phrase is the count", () => {
    expect(bulkPhrase("delete", 11, 10, false)).toBe("11");
    expect(bulkPhrase("delete", 10, 10, false)).toBeNull();
  });
  it("delete: required for production at any count", () => {
    expect(bulkPhrase("delete", 2, 10, true)).toBe("2");
  });
  it("threshold 0 means off", () => {
    expect(bulkPhrase("delete", 50, 0, false)).toBeNull();
    expect(bulkPhrase("delete", 1, 0, false)).toBeNull();
  });
  it("restart and cordon never need a phrase", () => {
    expect(bulkPhrase("restart", 50, 10, true)).toBeNull();
    expect(bulkPhrase("cordon", 50, 10, true)).toBeNull();
  });
});

describe("runBulk", () => {
  const items: BulkItem[] = ["a", "b", "c"].map((n) => ({ key: n, target: dep(n) }));
  it("runs prepare then execute per item, one live ticket at a time", async () => {
    const { ops, log, maxLive } = fakeOps();
    const res = await runBulk({ clusterId: "c1", kind: "delete", items, ops });
    expect(res.map((r) => r.status)).toEqual(["done", "done", "done"]);
    expect(maxLive()).toBe(1);
    expect(log).toEqual([
      "prepare:a:delete", "execute:t-a",
      "prepare:b:delete", "execute:t-b",
      "prepare:c:delete", "execute:t-c",
    ]);
  });
  it("maps kinds to the existing action types", async () => {
    const { ops, log } = fakeOps();
    await runBulk({ clusterId: "c1", kind: "restart", items: items.slice(0, 1), ops });
    await runBulk({ clusterId: "c1", kind: "cordon", items: [{ key: "n", target: node("n") }], ops });
    expect(log.filter((l) => l.startsWith("prepare"))).toEqual(["prepare:a:restart", "prepare:n:cordon"]);
  });
  it("records a failure and continues with the rest", async () => {
    const { ops } = fakeOps(["b"]);
    const res = await runBulk({ clusterId: "c1", kind: "delete", items, ops });
    expect(res.map((r) => r.status)).toEqual(["done", "failed", "done"]);
  });
  it("reports progress", async () => {
    const { ops } = fakeOps();
    const seen: number[] = [];
    await runBulk({ clusterId: "c1", kind: "delete", items, ops, onProgress: (d) => seen.push(d) });
    expect(seen).toEqual([1, 2, 3]);
  });
  it("abort marks the remainder skipped and stops calling ops", async () => {
    const { ops, log } = fakeOps();
    const ac = new AbortController();
    const res = await runBulk({
      clusterId: "c1", kind: "delete", items, ops, signal: ac.signal,
      onProgress: (d) => { if (d === 1) ac.abort(); },
    });
    expect(res.map((r) => r.status)).toEqual(["done", "skipped", "skipped"]);
    expect(log.length).toBe(2);
  });
});
