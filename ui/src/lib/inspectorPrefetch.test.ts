/**
 * CS-41 [red] — pod Inspector prefetch cache
 * (openspec/changes/cs-41-inspector-prefetch/design.md §2, spec.md).
 * Pure module: fake loader (deferred promises) + fake timers; no React.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PodDescribe } from "./api";
import {
  PREFETCH_CONCURRENCY,
  PREFETCH_DEFAULT_COUNT,
  PREFETCH_MAX_COUNT,
  PREFETCH_MAX_ENTRIES,
  PREFETCH_TTL_MS,
  clampPrefetchCount,
  createInspectorPrefetch,
  type LoadDescribe,
  type PodRef,
} from "./inspectorPrefetch";

type Call = {
  clusterId: string;
  namespace: string;
  pod: string;
  settled: boolean;
  resolve: (d: PodDescribe) => void;
  reject: (e: unknown) => void;
};

function fake() {
  const calls: Call[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const load: LoadDescribe = (clusterId, namespace, pod) =>
    new Promise<PodDescribe>((resolve, reject) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const call: Call = {
        clusterId,
        namespace,
        pod,
        settled: false,
        resolve: (d) => {
          call.settled = true;
          inFlight -= 1;
          resolve(d);
        },
        reject: (e) => {
          call.settled = true;
          inFlight -= 1;
          reject(e);
        },
      };
      calls.push(call);
    });
  return { calls, load, maxInFlight: () => maxInFlight };
}

const describeOf = (name: string): PodDescribe => ({ name }) as unknown as PodDescribe;
const pods = (n: number, ns = "shop"): PodRef[] =>
  Array.from({ length: n }, (_, i) => ({ namespace: ns, name: `pod-${String(i).padStart(2, "0")}` }));
const scope = (namespace = "shop", clusterId = "c1") => ({ clusterId, namespace });
const names = (calls: Call[]) => calls.map((c) => c.pod);
/** Let promise continuations run (fake timers do not flush microtasks). */
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve();
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-11-26T10:00:00Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("constants and count clamping", () => {
  it("pins the decided numbers", () => {
    expect(PREFETCH_DEFAULT_COUNT).toBe(20);
    expect(PREFETCH_MAX_COUNT).toBe(50);
    expect(PREFETCH_TTL_MS).toBe(30_000);
    expect(PREFETCH_MAX_ENTRIES).toBe(64);
    expect(PREFETCH_CONCURRENCY).toBe(4);
  });

  it("clamps to 0..50 and floors non-integers / NaN to 0", () => {
    expect(clampPrefetchCount(20)).toBe(20);
    expect(clampPrefetchCount(0)).toBe(0);
    expect(clampPrefetchCount(-3)).toBe(0);
    expect(clampPrefetchCount(999)).toBe(50);
    expect(clampPrefetchCount(7.9)).toBe(7);
    expect(clampPrefetchCount(Number.NaN)).toBe(0);
  });
});

describe("first N in display order", () => {
  it("prefetches exactly the first 20 rows, in the order given (not alphabetical)", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    const reversed = pods(30).reverse(); // display order = pod-29 … pod-00
    p.schedule(scope(), reversed, PREFETCH_DEFAULT_COUNT);
    for (let guard = 0; guard < 50; guard += 1) {
      const open = f.calls.filter((c) => !c.settled);
      if (open.length === 0) break;
      for (const c of open) c.resolve(describeOf(c.pod));
      await flush();
    }
    expect(names(f.calls)).toEqual(reversed.slice(0, 20).map((r) => r.name));
  });

  it("starts with the FIRST rows when the cap bites", () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), pods(30), 20);
    expect(names(f.calls)).toEqual(["pod-00", "pod-01", "pod-02", "pod-03"]);
  });

  it("uses each row's own namespace (all-namespaces list)", () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("*"), [{ namespace: "a", name: "x" }, { namespace: "b", name: "y" }], 20);
    expect(f.calls.map((c) => [c.namespace, c.pod])).toEqual([
      ["a", "x"],
      ["b", "y"],
    ]);
  });
});

describe("concurrency cap", () => {
  it("never has more than 4 requests in flight; a settled request frees a slot for the next row", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), pods(10), 10);
    expect(f.calls.length).toBe(4);
    f.calls[0]?.resolve(describeOf("pod-00"));
    await flush();
    expect(f.calls.length).toBe(5);
    expect(f.calls[4]?.pod).toBe("pod-04");
    f.calls[1]?.reject(new Error("boom"));
    await flush();
    expect(f.calls.length).toBe(6); // a rejection frees its slot too
    expect(f.maxInFlight()).toBeLessThanOrEqual(PREFETCH_CONCURRENCY);
  });

  it("honours a custom concurrency option", () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load, concurrency: 2 });
    p.schedule(scope(), pods(10), 10);
    expect(f.calls.length).toBe(2);
  });
});

describe("namespace / cluster switch", () => {
  it("cancels queued prefetches of the old scope (stale in-flight still count toward the cap)", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("shop"), pods(10, "shop"), 10); // 4 started, 6 queued
    p.schedule(scope("billing"), pods(2, "billing"), 10);
    expect(f.calls.length).toBe(4); // billing waits for a free slot
    for (const c of f.calls.slice(0, 4)) c.resolve(describeOf(c.pod));
    await flush();
    expect(f.calls.filter((c) => c.namespace === "shop").length).toBe(4); // pods 04..09 never started
    expect(f.calls.filter((c) => c.namespace === "billing").length).toBe(2);
    expect(f.maxInFlight()).toBeLessThanOrEqual(PREFETCH_CONCURRENCY);
  });

  it("discards the result of an in-flight request of a stale generation (not cached)", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("shop"), pods(2, "shop"), 10);
    const stale = f.calls[0];
    expect(stale).toBeDefined();
    p.schedule(scope("billing"), pods(1, "billing"), 10);
    stale?.resolve(describeOf("pod-00"));
    await flush();
    expect(p.peek("c1", "shop", "pod-00")).toBeNull();
  });

  it("a cluster change with the same namespace name is a new scope", () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("shop", "c1"), pods(1), 10);
    p.schedule(scope("shop", "c2"), pods(1), 10);
    expect(f.calls.map((c) => c.clusterId)).toEqual(["c1", "c2"]);
  });

  it("cancel() drops the queue; clear() also empties the cache", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), pods(10), 10);
    f.calls[0]?.resolve(describeOf("pod-00"));
    await flush();
    expect(p.peek("c1", "shop", "pod-00")?.kind).toBe("fresh");
    expect(f.calls.length).toBe(5); // 4 + 1 refill
    p.cancel();
    for (const c of f.calls) if (!c.settled) c.resolve(describeOf(c.pod));
    await flush();
    expect(f.calls.length).toBe(5); // nothing started after cancel
    p.clear();
    expect(p.peek("c1", "shop", "pod-00")).toBeNull();
  });
});

describe("no refetch storm", () => {
  it("watcher row updates (same scope, schedule called again) start nothing", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), pods(3), 20);
    for (const c of f.calls) c.resolve(describeOf(c.pod));
    await flush();
    expect(f.calls.length).toBe(3);
    p.schedule(scope(), [...pods(5)].reverse(), 20); // re-ordered, new rows appeared
    p.schedule(scope(), pods(5), 20);
    await flush();
    expect(f.calls.length).toBe(3);
  });

  it("an empty list does not consume the scope: the first non-empty list prefetches", () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), [], 20);
    expect(f.calls.length).toBe(0);
    p.schedule(scope(), pods(2), 20);
    expect(f.calls.length).toBe(2);
  });

  it("a pod already cached and fresh is skipped when the scope is scheduled again", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("shop"), pods(2, "shop"), 20);
    for (const c of [...f.calls]) c.resolve(describeOf(c.pod));
    await flush();
    p.schedule(scope("billing"), pods(1, "billing"), 20);
    p.schedule(scope("shop"), pods(2, "shop"), 20); // switch back within the TTL
    await flush();
    expect(f.calls.filter((c) => c.namespace === "shop").length).toBe(2);
  });
});

describe("peek / load: fresh hit, in-flight hit, miss", () => {
  it("a fresh hit exposes the data and fetchedAt", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), pods(1), 20);
    f.calls[0]?.resolve(describeOf("pod-00"));
    await flush();
    const hit = p.peek("c1", "shop", "pod-00");
    expect(hit?.kind).toBe("fresh");
    if (hit?.kind === "fresh") {
      expect(hit.data).toEqual(describeOf("pod-00"));
      expect(hit.fetchedAt).toBe(Date.now());
    }
  });

  it("an in-flight hit: peek returns the promise and load() joins it — no duplicate network call", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), pods(1), 20);
    const hit = p.peek("c1", "shop", "pod-00");
    expect(hit?.kind).toBe("inflight");
    const joined = p.load("c1", "shop", "pod-00");
    expect(f.calls.length).toBe(1);
    f.calls[0]?.resolve(describeOf("pod-00"));
    await expect(joined).resolves.toEqual(describeOf("pod-00"));
    if (hit?.kind === "inflight") await expect(hit.promise).resolves.toEqual(describeOf("pod-00"));
  });

  it("a joiner still receives the data when its request went stale (scope switch), but it is not cached", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("shop"), pods(1, "shop"), 20);
    const joined = p.load("c1", "shop", "pod-00");
    p.schedule(scope("billing"), pods(1, "billing"), 20);
    f.calls[0]?.resolve(describeOf("pod-00"));
    await expect(joined).resolves.toEqual(describeOf("pod-00"));
    expect(p.peek("c1", "shop", "pod-00")).toBeNull();
  });

  it("a miss: load() calls the network once and caches the success", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    expect(p.peek("c1", "shop", "pod-09")).toBeNull();
    const pr = p.load("c1", "shop", "pod-09");
    expect(f.calls.length).toBe(1);
    f.calls[0]?.resolve(describeOf("pod-09"));
    await pr;
    expect(p.peek("c1", "shop", "pod-09")?.kind).toBe("fresh");
  });

  it("load() never short-circuits on a fresh entry (revalidate): it calls the network and replaces the entry", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    const first = p.load("c1", "shop", "pod-00");
    f.calls[0]?.resolve(describeOf("pod-00"));
    await first;
    const second = p.load("c1", "shop", "pod-00");
    expect(f.calls.length).toBe(2);
    f.calls[1]?.resolve({ name: "pod-00-v2" } as unknown as PodDescribe);
    await second;
    const hit = p.peek("c1", "shop", "pod-00");
    expect(hit?.kind === "fresh" && (hit.data as unknown as { name: string }).name).toBe("pod-00-v2");
  });
});

describe("TTL and LRU", () => {
  it("an entry older than 30 s is a miss; scheduling the scope again refetches it", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("shop"), pods(1, "shop"), 20);
    f.calls[0]?.resolve(describeOf("pod-00"));
    await flush();
    vi.advanceTimersByTime(PREFETCH_TTL_MS - 1);
    expect(p.peek("c1", "shop", "pod-00")?.kind).toBe("fresh");
    vi.advanceTimersByTime(2);
    expect(p.peek("c1", "shop", "pod-00")).toBeNull();
    p.schedule(scope("billing"), pods(1, "billing"), 20);
    p.schedule(scope("shop"), pods(1, "shop"), 20);
    expect(f.calls.filter((c) => c.namespace === "shop").length).toBe(2);
  });

  it("evicts the least recently used entry beyond maxEntries", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load, maxEntries: 3 });
    for (const n of ["a", "b", "c"]) {
      const pr = p.load("c1", "ns", n);
      f.calls[f.calls.length - 1]?.resolve(describeOf(n));
      await pr;
    }
    p.peek("c1", "ns", "a"); // touch "a" → "b" is now the LRU
    const pr = p.load("c1", "ns", "d");
    f.calls[f.calls.length - 1]?.resolve(describeOf("d"));
    await pr;
    expect(p.peek("c1", "ns", "b")).toBeNull();
    expect(p.peek("c1", "ns", "a")?.kind).toBe("fresh");
    expect(p.peek("c1", "ns", "d")?.kind).toBe("fresh");
  });
});

describe("rejections", () => {
  it("are not cached, are swallowed for prefetches (no unhandled rejection) and are retried later", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope("shop"), pods(1, "shop"), 20);
    f.calls[0]?.reject({ kind: "k8s", reason: "Forbidden" });
    await flush();
    expect(p.peek("c1", "shop", "pod-00")).toBeNull();
    p.schedule(scope("billing"), pods(1, "billing"), 20);
    p.schedule(scope("shop"), pods(1, "shop"), 20);
    expect(f.calls.filter((c) => c.namespace === "shop").length).toBe(2);
  });

  it("load() passes a rejection through to the caller and does not cache it", async () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    const pr = p.load("c1", "shop", "pod-00");
    f.calls[0]?.reject(new Error("nope"));
    await expect(pr).rejects.toThrow("nope");
    expect(p.peek("c1", "shop", "pod-00")).toBeNull();
    void p.load("c1", "shop", "pod-00");
    expect(f.calls.length).toBe(2);
  });
});

describe("count 0 = off", () => {
  it("schedule with count 0 (or negative) starts no request", () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load });
    p.schedule(scope(), pods(5), 0);
    p.schedule(scope("other"), pods(5, "other"), -1);
    expect(f.calls.length).toBe(0);
  });

  it("a count above 50 is clamped to 50", () => {
    const f = fake();
    const p = createInspectorPrefetch({ load: f.load, concurrency: 100 });
    p.schedule(scope(), pods(80), 999);
    expect(f.calls.length).toBe(50);
  });
});
