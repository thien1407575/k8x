/**
 * CS-08b-2 acceptance tests — `describePodSpec` adapter
 * (openspec/changes/cs-08b-2-pod-spec/design.md §UI adapter).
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
    resourceDescribePodSpec: async (clusterId: string, namespace: string, pod: string) => {
      fake.calls.push(`${clusterId}:${namespace}:${pod}`);
      if (fake.fail) {
        return { status: "error", error: { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: get pods" } };
      }
      return {
        status: "ok",
        data: { volumes: [], containers: [], tolerations: [], nodeSelector: [], affinity: null, truncated: true },
      };
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import { describePodSpec } from "./api";
import { MOCK_PODS } from "./mock-data";
import { EMPTY_POD_SPEC, MOCK_POD_SPEC } from "./inspect/podSpec.fixtures";

beforeEach(() => {
  fake.calls.length = 0;
  fake.fail = false;
});

describe("fixture (mock) mode", () => {
  it("resolves a deep copy of the fixture", async () => {
    const name = "checkout-api-7d9f8b6c4-x2k9p";
    const r = await describePodSpec("prod-eu-west", "checkout", name);
    expect(r).toEqual(MOCK_POD_SPEC[name]);
    expect(r).not.toBe(MOCK_POD_SPEC[name]);
    expect(r.volumes[0]).not.toBe(MOCK_POD_SPEC[name].volumes[0]);
    expect(fake.calls).toHaveLength(0);
  });

  it("resolves an empty spec (fresh copy) for other fixture pods", async () => {
    const row = MOCK_PODS.find((p) => !Object.hasOwn(MOCK_POD_SPEC, p.name));
    if (row === undefined) throw new Error("fixture needs a pod without a pod-spec fixture");
    const r = await describePodSpec("prod-eu-west", row.namespace, row.name);
    expect(r).toEqual(EMPTY_POD_SPEC);
    expect(r).not.toBe(EMPTY_POD_SPEC);
  });

  it("rejects unknown pods (and prototype keys) with a k8s 404", async () => {
    for (const pod of ["nope", "constructor", "__proto__"]) {
      await expect(describePodSpec("prod-eu-west", "checkout", pod)).rejects.toMatchObject({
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

  it("calls resource_describe_pod_spec and returns its data", async () => {
    const r = await describePodSpec("kind-k8x-test", "default", "nginx-1");
    expect(fake.calls).toEqual(["kind-k8x-test:default:nginx-1"]);
    expect(r.truncated).toBe(true);
    expect(r.affinity).toBeNull();
  });

  it("rejects with the IpcError unchanged", async () => {
    fake.fail = true;
    await expect(describePodSpec("kind-k8x-test", "default", "nginx-1")).rejects.toEqual({
      kind: "k8s",
      code: 403,
      reason: "Forbidden",
      hint: "check RBAC: get pods",
    });
  });
});
