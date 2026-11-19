/**
 * CS-13 slice 13-4 acceptance tests — kind-schema cache
 * (openspec/changes/cs-13-monaco-schema/design.md section 4; contract in `schemaCache.ts`).
 */
import { describe, expect, it, vi } from "vitest";
import { SCHEMA_CACHE_MAX, SCHEMA_CACHE_TTL_MS, createSchemaCache, type SchemaGvr } from "./schemaCache";
import type { KindSchemaWire } from "./schemaEntry";

const DEP: SchemaGvr = { group: "apps", version: "v1", resource: "deployments" };
const POD: SchemaGvr = { group: "", version: "v1", resource: "pods" };

const ok = (kind: string): KindSchemaWire => ({
  status: "available",
  reason: null,
  schemaJson: "{}",
  crd: false,
  group: "apps",
  version: "v1",
  kind,
});
const un = (reason: KindSchemaWire["reason"]): KindSchemaWire => ({
  status: "unavailable",
  reason,
  schemaJson: null,
  crd: false,
  group: "",
  version: "v1",
  kind: "X",
});

describe("createSchemaCache", () => {
  it("exports the frozen limits", () => {
    expect(SCHEMA_CACHE_TTL_MS).toBe(600_000);
    expect(SCHEMA_CACHE_MAX).toBe(64);
  });

  it("fetches once per cluster+gvr and serves the rest from cache", async () => {
    const fetch = vi.fn(async () => ok("Deployment"));
    const c = createSchemaCache({ fetch });
    const a = await c.get("c1", DEP);
    const b = await c.get("c1", DEP);
    expect(a).toEqual(b);
    expect(fetch).toHaveBeenCalledTimes(1);
    await c.get("c2", DEP);
    await c.get("c1", POD);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(c.size()).toBe(3);
  });

  it("de-duplicates concurrent requests", async () => {
    const fetch = vi.fn(async () => ok("Deployment"));
    const c = createSchemaCache({ fetch });
    await Promise.all([c.get("c1", DEP), c.get("c1", DEP), c.get("c1", DEP)]);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("expires entries after the ttl", async () => {
    let t = 1000;
    const fetch = vi.fn(async () => ok("Deployment"));
    const c = createSchemaCache({ fetch, now: () => t });
    await c.get("c1", DEP);
    t += SCHEMA_CACHE_TTL_MS - 1;
    await c.get("c1", DEP);
    expect(fetch).toHaveBeenCalledTimes(1);
    t += 2;
    await c.get("c1", DEP);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("never rejects and does not cache failures, timeouts or forbidden", async () => {
    const fetch = vi
      .fn<(c: string, g: SchemaGvr) => Promise<KindSchemaWire>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValueOnce(un("timeout"))
      .mockResolvedValueOnce(un("forbidden"))
      .mockResolvedValue(ok("Deployment"));
    const c = createSchemaCache({ fetch });
    expect(await c.get("c1", DEP)).toMatchObject({ status: "unavailable", reason: "invalid" });
    expect(await c.get("c1", DEP)).toMatchObject({ reason: "timeout" });
    expect(await c.get("c1", DEP)).toMatchObject({ reason: "forbidden" });
    expect(await c.get("c1", DEP)).toMatchObject({ status: "available" });
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(c.size()).toBe(1);
  });

  it("caches stable negatives (kindNotFound, noOpenapi, tooLarge)", async () => {
    const fetch = vi.fn(async () => un("kindNotFound"));
    const c = createSchemaCache({ fetch });
    await c.get("c1", DEP);
    await c.get("c1", DEP);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("invalidates one cluster only", async () => {
    const fetch = vi.fn(async () => ok("Deployment"));
    const c = createSchemaCache({ fetch });
    await c.get("c1", DEP);
    await c.get("c2", DEP);
    c.invalidateCluster("c1");
    expect(c.size()).toBe(1);
    await c.get("c2", DEP);
    expect(fetch).toHaveBeenCalledTimes(2);
    await c.get("c1", DEP);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("is bounded: the oldest entry is evicted past max", async () => {
    const fetch = vi.fn(async () => ok("Deployment"));
    const c = createSchemaCache({ fetch, max: 2 });
    await c.get("c1", DEP);
    await c.get("c2", DEP);
    await c.get("c3", DEP);
    expect(c.size()).toBe(2);
    await c.get("c1", DEP);
    expect(fetch).toHaveBeenCalledTimes(4);
  });
});
