/**
 * CS-13a-1 acceptance tests — `discoverResources` / `listResourceTable` in
 * Tauri mode (openspec/changes/cs-13a-discovery-generic-table/design.md
 * §UI adapter). `window.__TAURI_INTERNALS__` is set and `./bindings` is
 * replaced with a recording fake — no backend.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOCK_DISCOVERY } from "./discovery/fixtures";

const fake = vi.hoisted(() => ({
  calls: [] as unknown[][],
  fail: null as null | Record<string, unknown>,
}));

vi.mock("./bindings", () => ({
  commands: {
    resourceDiscover: async (clusterId: string, refresh: boolean) => {
      fake.calls.push(["resourceDiscover", clusterId, refresh]);
      if (fake.fail) return { status: "error", error: fake.fail };
      return { status: "ok", data: { ...MOCK_DISCOVERY, fetchedAt: "from-rust" } };
    },
    resourceListTable: async (request: unknown) => {
      fake.calls.push(["resourceListTable", request]);
      if (fake.fail) return { status: "error", error: fake.fail };
      return { status: "ok", data: { gvr: "from-rust" } };
    },
  },
  events: {},
}));

import { discoverResources, listResourceTable } from "./api";

beforeEach(() => {
  fake.calls = [];
  fake.fail = null;
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
});

afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("discovery adapters — Tauri mode", () => {
  it("calls resourceDiscover with the refresh flag (default false)", async () => {
    expect((await discoverResources("kind-a")).fetchedAt).toBe("from-rust");
    await discoverResources("kind-a", true);
    expect(fake.calls).toEqual([
      ["resourceDiscover", "kind-a", false],
      ["resourceDiscover", "kind-a", true],
    ]);
  });

  it("passes exactly the request fields to resourceListTable", async () => {
    const request = {
      clusterId: "kind-a",
      group: "apps",
      version: "v1",
      resource: "deployments",
      namespace: null,
      allNamespaces: true,
      labelSelector: "app=web",
      fieldSelector: null,
      limit: 100,
      continueToken: "tok",
    };
    const page = await listResourceTable({ ...request });
    expect(page).toEqual({ gvr: "from-rust" });
    expect(fake.calls).toEqual([["resourceListTable", request]]);
  });

  it("rethrows the typed IpcError verbatim", async () => {
    fake.fail = { kind: "k8s", code: 404, reason: "resource type not found", hint: "refresh" };
    await expect(discoverResources("kind-a")).rejects.toEqual(fake.fail);
    await expect(
      listResourceTable({
        clusterId: "kind-a",
        group: "",
        version: "v1",
        resource: "pods",
        namespace: "default",
        allNamespaces: false,
        labelSelector: null,
        fieldSelector: null,
        limit: null,
        continueToken: null,
      }),
    ).rejects.toEqual(fake.fail);
  });
});
