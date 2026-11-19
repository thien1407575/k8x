/**
 * CS-13-3 acceptance tests — `resourceSchema` adapter
 * (openspec/changes/cs-13-monaco-schema/design.md §4, tasks.md 13-3).
 * Planner-owned — READ-ONLY for implementers. Tauri mode: `window.__TAURI_INTERNALS__`
 * is set and `./bindings` is replaced by a recording fake (the generated
 * `commands.resourceSchema` lands with `just gen-types` in 13-3). Mock mode:
 * no `__TAURI_INTERNALS__`, no IPC at all.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KindSchemaWire } from "./schema/schemaEntry";

const fake = vi.hoisted(() => ({
  calls: [] as unknown[][],
  fail: null as null | Record<string, unknown>,
  data: null as unknown,
}));

vi.mock("./bindings", () => ({
  commands: {
    resourceSchema: async (clusterId: string, group: string, version: string, resource: string) => {
      fake.calls.push(["resourceSchema", clusterId, group, version, resource]);
      if (fake.fail) return { status: "error", error: fake.fail };
      return { status: "ok", data: fake.data };
    },
  },
  events: {},
}));

import { resourceSchema } from "./api";
import { createSchemaCache } from "./schema/schemaCache";

const AVAILABLE: KindSchemaWire = {
  status: "available",
  reason: null,
  schemaJson: '{"$ref":"#/definitions/X","definitions":{"X":{"type":"object"}}}',
  crd: false,
  group: "apps",
  version: "v1",
  kind: "Deployment",
};
const GVR = { group: "apps", version: "v1", resource: "deployments" };

beforeEach(() => {
  fake.calls = [];
  fake.fail = null;
  fake.data = AVAILABLE;
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("resourceSchema — Tauri mode", () => {
  it("calls resourceSchema with (clusterId, group, version, resource) and returns the wire verbatim", async () => {
    await expect(resourceSchema("kind-a", GVR)).resolves.toEqual(AVAILABLE);
    expect(fake.calls).toEqual([["resourceSchema", "kind-a", "apps", "v1", "deployments"]]);
  });

  it("passes the core group as the empty string, never null", async () => {
    await resourceSchema("kind-a", { group: "", version: "v1", resource: "pods" });
    expect(fake.calls).toEqual([["resourceSchema", "kind-a", "", "v1", "pods"]]);
  });

  it("rethrows the typed IpcError verbatim", async () => {
    fake.fail = { kind: "notFound", message: "cluster `kind-a` is not connected" };
    await expect(resourceSchema("kind-a", GVR)).rejects.toEqual(fake.fail);
    expect(fake.calls).toHaveLength(1);
  });
});

describe("resourceSchema — behind the schema cache", () => {
  it("a rejection reaches the IPC, resolves to unavailable/invalid and is not cached", async () => {
    const cache = createSchemaCache({ fetch: resourceSchema });
    fake.fail = { kind: "invalid", message: "boom" };
    const failed = await cache.get("kind-a", GVR);
    expect(fake.calls).toHaveLength(1);
    expect(failed).toMatchObject({ status: "unavailable", reason: "invalid", schemaJson: null });
    expect(JSON.stringify(failed)).not.toContain("boom");

    fake.fail = null;
    await expect(cache.get("kind-a", GVR)).resolves.toEqual(AVAILABLE);
    expect(fake.calls).toHaveLength(2);
  });

  it("concurrent gets of one kind share one IPC and a hit makes none", async () => {
    const cache = createSchemaCache({ fetch: resourceSchema });
    const [a, b] = await Promise.all([cache.get("kind-a", GVR), cache.get("kind-a", GVR)]);
    expect(a).toEqual(AVAILABLE);
    expect(b).toEqual(AVAILABLE);
    await cache.get("kind-a", GVR);
    expect(fake.calls).toEqual([["resourceSchema", "kind-a", "apps", "v1", "deployments"]]);
  });
});

describe("resourceSchema — mock mode", () => {
  it("resolves unavailable/noOpenapi without any IPC", async () => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    const wire = await resourceSchema("kind-a", GVR);
    expect(wire).toMatchObject({
      status: "unavailable",
      reason: "noOpenapi",
      schemaJson: null,
      group: "apps",
      version: "v1",
    });
    expect(fake.calls).toEqual([]);
  });
});
