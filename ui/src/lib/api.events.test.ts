/**
 * CS-08b-1 acceptance tests — `podEvents` adapter
 * (openspec/changes/cs-08b-inspector-events/design.md §UI adapter).
 *
 * Fixture mode runs with no Tauri; Tauri mode is simulated by setting
 * `window.__TAURI_INTERNALS__` and replacing `./bindings` with a recording
 * fake — no backend.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  calls: [] as string[],
  fail: false,
}));

vi.mock("./bindings", () => ({
  commands: {
    resourceEvents: async (clusterId: string, namespace: string, kind: string, name: string) => {
      fake.calls.push(`${clusterId}:${namespace}:${kind}:${name}`);
      if (fake.fail) {
        return { status: "error", error: { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: list events" } };
      }
      return { status: "ok", data: { events: [], truncated: true } };
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import { podEvents } from "./api";
import { MOCK_PODS } from "./mock-data";
import { MOCK_POD_EVENTS } from "./inspect/events.fixtures";

beforeEach(() => {
  fake.calls.length = 0;
  fake.fail = false;
});

describe("fixture (mock) mode", () => {
  it("resolves a deep copy of the fixture", async () => {
    const name = "checkout-api-7d9f8b6c4-x2k9p";
    const r = await podEvents("prod-eu-west", "checkout", name);
    expect(r).toEqual(MOCK_POD_EVENTS[name]);
    expect(r).not.toBe(MOCK_POD_EVENTS[name]);
    expect(r.events[0]).not.toBe(MOCK_POD_EVENTS[name].events[0]);
    expect(fake.calls).toHaveLength(0);
  });

  it("resolves no events for other fixture pods", async () => {
    const row = MOCK_PODS.find((p) => !Object.hasOwn(MOCK_POD_EVENTS, p.name));
    if (row === undefined) throw new Error("fixture needs a pod without an events fixture");
    expect(await podEvents("prod-eu-west", row.namespace, row.name)).toEqual({ events: [], truncated: false });
  });

  it("rejects unknown pods (and prototype keys) with a k8s 404", async () => {
    for (const pod of ["nope", "constructor", "__proto__"]) {
      await expect(podEvents("prod-eu-west", "checkout", pod)).rejects.toMatchObject({
        kind: "k8s",
        code: 404,
        reason: "NotFound",
      });
    }
  });
});

describe("tauri mode", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("calls resource_events with kind Pod and returns its data", async () => {
    const r = await podEvents("kind-k8x-test", "default", "nginx-1");
    expect(fake.calls).toEqual(["kind-k8x-test:default:Pod:nginx-1"]);
    expect(r).toEqual({ events: [], truncated: true });
  });

  it("rejects with the IpcError unchanged", async () => {
    fake.fail = true;
    await expect(podEvents("kind-k8x-test", "default", "nginx-1")).rejects.toEqual({
      kind: "k8s",
      code: 403,
      reason: "Forbidden",
      hint: "check RBAC: list events",
    });
  });
});
