/**
 * CS-08a acceptance tests — `describePod` adapter
 * (openspec/changes/cs-08a-row-keys-describe/design.md §UI adapter).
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
    resourceDescribePod: async (clusterId: string, namespace: string, pod: string) => {
      fake.calls.push(`${clusterId}:${namespace}:${pod}`);
      if (fake.fail) {
        return { status: "error", error: { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC" } };
      }
      return { status: "ok", data: { name: pod, namespace, status: "Running" } };
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import { describePod } from "./api";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./mock-data";

beforeEach(() => {
  fake.calls.length = 0;
  fake.fail = false;
});

describe("fixture (mock) mode", () => {
  it("resolves a deep copy of the fixture", async () => {
    const name = "checkout-api-7d9f8b6c4-x2k9p";
    const d = await describePod("prod-eu-west", "checkout", name);
    expect(d).toEqual(MOCK_POD_DESCRIBE[name]);
    expect(d).not.toBe(MOCK_POD_DESCRIBE[name]);
    expect(d.containers[0]).not.toBe(MOCK_POD_DESCRIBE[name].containers[0]);
    expect(fake.calls).toHaveLength(0);
  });

  it("synthesizes a minimal describe for other fixture pods", async () => {
    const row = MOCK_PODS.find((p) => !Object.hasOwn(MOCK_POD_DESCRIBE, p.name));
    if (row === undefined) throw new Error("fixture needs a pod without a describe fixture");
    expect(await describePod("prod-eu-west", row.namespace, row.name)).toEqual({
      name: row.name,
      namespace: row.namespace,
      status: row.status,
      phase: null,
      node: row.node,
      podIp: row.ip,
      hostIp: null,
      qosClass: null,
      serviceAccount: null,
      priorityClass: null,
      controlledBy: null,
      createdAt: null,
      labels: [],
      annotations: [],
      lastAppliedBytes: null,
      conditions: [],
      containers: [],
      truncated: false,
    });
  });

  it("rejects unknown pods (and prototype keys) with a k8s 404", async () => {
    for (const pod of ["nope", "constructor", "__proto__"]) {
      await expect(describePod("prod-eu-west", "checkout", pod)).rejects.toMatchObject({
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

  it("calls the command and returns its data", async () => {
    const d = await describePod("kind-k8x-test", "default", "nginx-1");
    expect(fake.calls).toEqual(["kind-k8x-test:default:nginx-1"]);
    expect(d).toMatchObject({ name: "nginx-1", namespace: "default", status: "Running" });
  });

  it("rejects with the IpcError unchanged", async () => {
    fake.fail = true;
    await expect(describePod("kind-k8x-test", "default", "nginx-1")).rejects.toEqual({
      kind: "k8s",
      code: 403,
      reason: "Forbidden",
      hint: "check RBAC",
    });
  });
});
