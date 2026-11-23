/**
 * CS-28-3w IMPLEMENTER tests — G2 L2 (g2-review.md): the UI treats
 * `namespace: ""` as cluster-scoped, but the backend refuses `Some("")`
 * (it is not a namespace). The `mutation.ts` IPC wrappers MUST normalize
 * `""` to `null` BEFORE sending, so a cluster-scoped target reaches
 * `resource_mutation_access` / `resource_mutation_prepare` as `null`.
 * Namespaced targets pass through unchanged; `executeMutation` carries no
 * target (the ticket holds it). Tauri mode is simulated exactly as in the
 * READ-ONLY `mutation.test.ts` (`window.__TAURI_INTERNALS__` + a recording
 * `../bindings` fake); that file's frozen pins stay green unedited.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  calls: [] as Array<{ cmd: string; args: unknown[] }>,
  reply: { status: "ok", data: null } as unknown,
}));

vi.mock("../bindings", () => ({
  commands: {
    resourceMutationAccess: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "access", args });
      return fake.reply;
    },
    resourceMutationPrepare: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "prepare", args });
      return fake.reply;
    },
    resourceMutationExecute: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "execute", args });
      return fake.reply;
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import { executeMutation, mutationAccess, prepareMutation, type ResourceRef } from "./mutation";

const NS: ResourceRef = { group: "", version: "v1", resource: "namespaces", namespace: null, name: "scratch" };
const ACCESS = { delete: "allowed", scale: "notApplicable", restart: "notApplicable" };
const PLAN = {
  confirmId: "c-1",
  action: { type: "delete" },
  kind: "Namespace",
  namespace: "",
  name: "scratch",
  controller: null,
  currentReplicas: null,
  terminating: false,
  expiresInSecs: 120,
};

beforeEach(() => {
  (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  fake.calls.length = 0;
});
afterEach(() => {
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("CS-28 G2 L2 — namespace \"\" is normalized to null before IPC", () => {
  it("mutationAccess sends null for a cluster-scoped target carried as \"\"; null stays null", async () => {
    fake.reply = { status: "ok", data: ACCESS };
    await expect(mutationAccess("kind", { ...NS, namespace: "" })).resolves.toEqual(ACCESS);
    await expect(mutationAccess("kind", NS)).resolves.toEqual(ACCESS);
    expect(fake.calls).toEqual([
      { cmd: "access", args: ["kind", { ...NS, namespace: null }] },
      { cmd: "access", args: ["kind", NS] },
    ]);
  });

  it("prepareMutation sends null for \"\"; a namespaced target passes through unchanged", async () => {
    fake.reply = { status: "ok", data: PLAN };
    await expect(
      prepareMutation({ clusterId: "kind", target: { ...NS, namespace: "" }, action: { type: "delete" } }),
    ).resolves.toEqual(PLAN);
    const pod: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "shop", name: "web-0" };
    await expect(prepareMutation({ clusterId: "kind", target: pod, action: { type: "delete" } })).resolves.toEqual(PLAN);
    expect(fake.calls).toEqual([
      {
        cmd: "prepare",
        args: [{ clusterId: "kind", target: { ...NS, namespace: null }, action: { type: "delete" } }],
      },
      { cmd: "prepare", args: [{ clusterId: "kind", target: pod, action: { type: "delete" } }] },
    ]);
  });

  it("executeMutation is unchanged — it carries no target (the ticket holds it)", async () => {
    const done = { action: { type: "delete" }, namespace: "", name: "scratch" };
    fake.reply = { status: "ok", data: done };
    await expect(executeMutation({ clusterId: "kind", confirmId: "c-1" })).resolves.toEqual(done);
    expect(fake.calls).toEqual([{ cmd: "execute", args: [{ clusterId: "kind", confirmId: "c-1" }] }]);
  });
});
