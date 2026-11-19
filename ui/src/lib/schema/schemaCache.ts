/**
 * Per-cluster, per-GVR kind-schema cache with in-flight de-duplication
 * (CS-13, slice 13-4, Zone C). design.md section 4 (frozen).
 *
 * STUB: bodies are placeholders; tests (`schemaCache.test.ts`) fail until
 * the implementer fills them in.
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

export function createSchemaCache(_opts: SchemaCacheOptions): SchemaCache {
  return {
    get: () => Promise.reject(new Error("cs-13 stub")),
    invalidateCluster: () => undefined,
    size: () => 0,
  };
}
