/**
 * CS-41 — in-memory prefetch cache for pod Inspector describe data
 * (openspec/changes/cs-41-inspector-prefetch/design.md §2). Signatures are
 * frozen by `inspectorPrefetch.test.ts`. Memory only: no storage, no logging;
 * the payload is an opaque value.
 */
import type { PodDescribe } from "./api";

export type LoadDescribe = (clusterId: string, namespace: string, pod: string) => Promise<PodDescribe>;

export const PREFETCH_DEFAULT_COUNT = 20;
export const PREFETCH_MAX_COUNT = 50;
export const PREFETCH_TTL_MS = 30_000;
export const PREFETCH_MAX_ENTRIES = 64;
export const PREFETCH_CONCURRENCY = 4;

/** One pod of the displayed list (display order is the caller's). */
export type PodRef = { readonly namespace: string; readonly name: string };

export type PrefetchHit =
  | { readonly kind: "fresh"; readonly data: PodDescribe; readonly fetchedAt: number }
  | { readonly kind: "inflight"; readonly promise: Promise<PodDescribe> };

export type PrefetchOptions = {
  /** The real network loader (`describePod`). */
  load: LoadDescribe;
  /** Clock, default `Date.now` (fake timers move it). */
  now?: () => number;
  ttlMs?: number;
  maxEntries?: number;
  concurrency?: number;
};

export type InspectorPrefetch = {
  /**
   * Prefetch describe for the first `count` (clamped) of `pods`, in the order
   * given. `scope` = cluster + namespace of the displayed list. A call with
   * the SAME scope as the last non-empty schedule is a no-op (watcher row
   * updates); empty `pods` is a no-op that does not consume the scope; a new
   * scope cancels queued work and bumps the generation.
   */
  schedule(scope: { clusterId: string; namespace: string }, pods: readonly PodRef[], count: number): void;
  /** Fresh cache entry, or the in-flight request, or `null` (miss / expired). */
  peek(clusterId: string, namespace: string, pod: string): PrefetchHit | null;
  /**
   * Cache-aware `LoadDescribe`: joins an in-flight request for the key, else
   * calls the network loader once. A success is cached (unless its generation
   * is stale); a rejection is never cached.
   */
  load: LoadDescribe;
  /** Drop queued prefetches and bump the generation (in-flight ones finish, results discarded). */
  cancel(): void;
  /** `cancel()` + empty the cache. */
  clear(): void;
};

export function clampPrefetchCount(n: number): number {
  if (Number.isNaN(n) || n <= 0) return 0;
  return Math.min(Math.floor(n), PREFETCH_MAX_COUNT);
}

type CacheEntry = { readonly data: PodDescribe; readonly fetchedAt: number };
type QueueItem = { readonly clusterId: string; readonly namespace: string; readonly name: string };

const podKey = (clusterId: string, namespace: string, pod: string): string =>
  `${clusterId}/${namespace}/${pod}`;

export function createInspectorPrefetch(opts: PrefetchOptions): InspectorPrefetch {
  const network = opts.load;
  const now = opts.now ?? (() => Date.now());
  const ttlMs = opts.ttlMs ?? PREFETCH_TTL_MS;
  const maxEntries = opts.maxEntries ?? PREFETCH_MAX_ENTRIES;
  const concurrency = opts.concurrency ?? PREFETCH_CONCURRENCY;

  // Map insertion order doubles as LRU order (oldest first).
  const cache = new Map<string, CacheEntry>();
  const inflight = new Map<string, Promise<PodDescribe>>();
  let queue: QueueItem[] = [];
  let generation = 0;
  let lastScopeKey: string | null = null;
  // Prefetch requests currently on the network (stale ones keep their slot).
  let active = 0;

  const isFresh = (entry: CacheEntry): boolean => now() - entry.fetchedAt < ttlMs;

  const store = (key: string, data: PodDescribe): void => {
    cache.delete(key);
    cache.set(key, { data, fetchedAt: now() });
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next();
      if (oldest.done === true) break;
      cache.delete(oldest.value);
    }
  };

  const request = (item: QueueItem, prefetch: boolean): Promise<PodDescribe> => {
    const key = podKey(item.clusterId, item.namespace, item.name);
    const gen = generation;
    if (prefetch) active += 1;
    const tracked: Promise<PodDescribe> = network(item.clusterId, item.namespace, item.name).then(
      (data) => {
        if (inflight.get(key) === tracked) inflight.delete(key);
        if (gen === generation) store(key, data);
        if (prefetch) {
          active -= 1;
          pump();
        }
        return data;
      },
      (err: unknown) => {
        if (inflight.get(key) === tracked) inflight.delete(key);
        if (prefetch) {
          active -= 1;
          pump();
        }
        throw err;
      },
    );
    inflight.set(key, tracked);
    // The prefetch branch has no consumer: swallow its rejection.
    if (prefetch) tracked.catch(() => undefined);
    return tracked;
  };

  function pump(): void {
    while (active < concurrency) {
      const item = queue.shift();
      if (item === undefined) return;
      const key = podKey(item.clusterId, item.namespace, item.name);
      const cached = cache.get(key);
      if ((cached !== undefined && isFresh(cached)) || inflight.has(key)) continue;
      void request(item, true);
    }
  }

  const cancel = (): void => {
    queue = [];
    generation += 1;
    lastScopeKey = null;
  };

  return {
    schedule(scope, pods, count) {
      const n = clampPrefetchCount(count);
      if (n === 0 || pods.length === 0) return;
      const scopeKey = `${scope.clusterId}/${scope.namespace}`;
      if (scopeKey === lastScopeKey) return;
      generation += 1;
      lastScopeKey = scopeKey;
      queue = pods
        .slice(0, n)
        .map((p) => ({ clusterId: scope.clusterId, namespace: p.namespace, name: p.name }));
      pump();
    },
    peek(clusterId, namespace, pod) {
      const key = podKey(clusterId, namespace, pod);
      const entry = cache.get(key);
      if (entry !== undefined) {
        if (isFresh(entry)) {
          cache.delete(key);
          cache.set(key, entry);
          return { kind: "fresh", data: entry.data, fetchedAt: entry.fetchedAt };
        }
        cache.delete(key);
      }
      const pending = inflight.get(key);
      return pending === undefined ? null : { kind: "inflight", promise: pending };
    },
    load(clusterId, namespace, pod) {
      const pending = inflight.get(podKey(clusterId, namespace, pod));
      if (pending !== undefined) return pending;
      return request({ clusterId, namespace, name: pod }, false);
    },
    cancel,
    clear() {
      cancel();
      cache.clear();
    },
  };
}
