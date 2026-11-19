/**
 * Per-cluster, per-GVR kind-schema cache with in-flight de-duplication
 * (CS-13, slice 13-4, Zone C). design.md section 4 (frozen).
 *
 * TTL 10 min, max 64 entries (oldest evicted), keyed by clusterId + GVR so
 * schemas never leak across clusters (design T7). `get` never rejects: a
 * rejected fetch resolves to a static `unavailable/invalid` wire. Transient
 * negatives (timeout/forbidden/invalid) are not cached; stable results
 * (available, tooLarge, kindNotFound, noOpenapi) are.
 */
import type { KindSchemaWire } from "./schemaEntry";

export const SCHEMA_CACHE_TTL_MS = 10 * 60 * 1000;
export const SCHEMA_CACHE_MAX = 64;

export type SchemaGvr = { group: string; version: string; resource: string };
export type FetchKindSchema = (clusterId: string, gvr: SchemaGvr) => Promise<KindSchemaWire>;

export type SchemaCache = {
  /** Never rejects: a rejected fetch resolves to `{ status: "unavailable", reason: "invalid" }` (not cached). */
  get(clusterId: string, gvr: SchemaGvr): Promise<KindSchemaWire>;
  invalidateCluster(clusterId: string): void;
  size(): number;
};

export type SchemaCacheOptions = {
  fetch: FetchKindSchema;
  ttlMs?: number;
  max?: number;
  now?: () => number;
};

type CachedEntry = { clusterId: string; wire: KindSchemaWire; expiresAt: number };
type InflightEntry = { clusterId: string; promise: Promise<KindSchemaWire> };

/** Unambiguous key: clusterId/GVR parts may contain any character. */
function cacheKey(clusterId: string, gvr: SchemaGvr): string {
  return JSON.stringify([clusterId, gvr.group, gvr.version, gvr.resource]);
}

/** Stable results are cached; transient failures are always re-fetched. */
function isCacheable(wire: KindSchemaWire): boolean {
  if (wire.status === "available" || wire.status === "tooLarge") return true;
  return wire.reason === "kindNotFound" || wire.reason === "noOpenapi";
}

/** Static fallback for a rejected fetch: no server text, never cached. */
function invalidWire(gvr: SchemaGvr): KindSchemaWire {
  return {
    status: "unavailable",
    reason: "invalid",
    schemaJson: null,
    crd: false,
    group: gvr.group,
    version: gvr.version,
    kind: "",
  };
}

export function createSchemaCache(opts: SchemaCacheOptions): SchemaCache {
  const ttlMs = opts.ttlMs ?? SCHEMA_CACHE_TTL_MS;
  const max = opts.max ?? SCHEMA_CACHE_MAX;
  const now = opts.now ?? Date.now;
  const entries = new Map<string, CachedEntry>();
  const inflight = new Map<string, InflightEntry>();
  // Bumped on invalidateCluster so an in-flight fetch started before the
  // invalidation cannot re-populate the cache with a stale result.
  const epochs = new Map<string, number>();

  function evict(): void {
    while (entries.size > max) {
      const oldest = entries.keys().next().value;
      if (oldest === undefined) break;
      entries.delete(oldest);
    }
  }

  return {
    get(clusterId: string, gvr: SchemaGvr): Promise<KindSchemaWire> {
      const key = cacheKey(clusterId, gvr);
      const hit = entries.get(key);
      if (hit !== undefined) {
        if (now() < hit.expiresAt) {
          // Refresh LRU recency without extending the TTL.
          entries.delete(key);
          entries.set(key, hit);
          return Promise.resolve(hit.wire);
        }
        entries.delete(key);
      }
      const pending = inflight.get(key);
      if (pending !== undefined) return pending.promise;

      const epoch = epochs.get(clusterId) ?? 0;
      // Promise.resolve().then(...) keeps every handler async (a fetch that
      // throws synchronously still resolves to the static fallback) and the
      // inflight entry is always registered before a handler can run.
      const promise = Promise.resolve()
        .then(() => opts.fetch(clusterId, gvr))
        .then(
          (wire) => {
            if (isCacheable(wire) && (epochs.get(clusterId) ?? 0) === epoch) {
              entries.set(key, { clusterId, wire, expiresAt: now() + ttlMs });
              evict();
            }
            return wire;
          },
          () => invalidWire(gvr),
        )
        .finally(() => {
          const cur = inflight.get(key);
          if (cur !== undefined && cur.promise === promise) inflight.delete(key);
        });
      inflight.set(key, { clusterId, promise });
      return promise;
    },

    invalidateCluster(clusterId: string): void {
      for (const [key, entry] of entries) {
        if (entry.clusterId === clusterId) entries.delete(key);
      }
      for (const [key, entry] of inflight) {
        if (entry.clusterId === clusterId) inflight.delete(key);
      }
      epochs.set(clusterId, (epochs.get(clusterId) ?? 0) + 1);
    },

    size(): number {
      return entries.size;
    },
  };
}
