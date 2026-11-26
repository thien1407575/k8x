/**
 * CS-41 STUB — signatures are FROZEN by `inspectorPrefetch.test.ts`
 * (openspec/changes/cs-41-inspector-prefetch/design.md §2). The implementer
 * (slice 41-1) replaces the body; the exports below must keep their names,
 * parameter lists and semantics.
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

export function clampPrefetchCount(_n: number): number {
  throw new Error("not implemented (CS-41 slice 41-1)");
}

export function createInspectorPrefetch(_opts: PrefetchOptions): InspectorPrefetch {
  throw new Error("not implemented (CS-41 slice 41-1)");
}
