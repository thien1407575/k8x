/**
 * CS-12-2 acceptance — mutation IPC adapter + pure helpers
 * (openspec/changes/cs-12-mutations/design.md §4.1). Planner-owned —
 * READ-ONLY for implementers. Tauri mode is simulated with
 * `window.__TAURI_INTERNALS__` + a recording `../bindings` fake.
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

import {
  CONFIRM_PHRASE_DELETE,
  CONFIRM_PHRASE_FORCE,
  MAX_SCALE_REPLICAS,
  MUTATION_KINDS,
  MUTATION_NEEDS_DESKTOP,
  accessReason,
  actionsFor,
  blastRadius,
  doneText,
  executeMutation,
  mutationAccess,
  planSummary,
  prepareMutation,
  requiredPhrase,
  supportsForceDelete,
  targetFromGvr,
  type MutationPlan,
  type ResourceRef,
} from "./mutation";

const POD: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "shop", name: "web-0" };
const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "api" };

function plan(over: Partial<MutationPlan> = {}): MutationPlan {
  return {
    confirmId: "c-1",
    action: { type: "delete" },
    kind: "Pod",
    namespace: "shop",
    name: "web-0",
    controller: null,
    currentReplicas: null,
    terminating: false,
    expiresInSecs: 120,
    ...over,
  };
}

beforeEach(() => {
  fake.calls.length = 0;
  fake.reply = { status: "ok", data: null };
});

describe("pure helpers", () => {
  it("targetFromGvr parses core and grouped keys; rejects malformed ones", () => {
    expect(targetFromGvr("v1/pods", "shop", "web-0")).toEqual(POD);
    expect(targetFromGvr("apps/v1/deployments", "shop", "api")).toEqual(DEPLOY);
    expect(targetFromGvr("example.com/v1alpha1/widgets", "a", "w")).toEqual({
      group: "example.com",
      version: "v1alpha1",
      resource: "widgets",
      namespace: "a",
      name: "w",
    });
    for (const bad of ["", "pods", "a/b/c/d", "/v1/pods", "apps//deployments"]) {
      expect(targetFromGvr(bad, "shop", "x"), bad).toBeNull();
    }
  });

  it("actionsFor mirrors the backend supports matrix", () => {
    const at = (gvr: string, ns: string | null = "s") => {
      const t = targetFromGvr(gvr, "s", "x");
      if (t === null) throw new Error(gvr);
      return actionsFor({ ...t, namespace: ns });
    };
    expect(MUTATION_KINDS).toEqual(["delete", "scale", "restart"]);
    expect(at("v1/pods")).toEqual(["delete"]);
    expect(at("apps/v1/deployments")).toEqual(["delete", "scale", "restart"]);
    expect(at("apps/v1/statefulsets")).toEqual(["delete", "scale", "restart"]);
    expect(at("apps/v1/replicasets")).toEqual(["delete", "scale"]);
    expect(at("apps/v1/daemonsets")).toEqual(["delete", "restart"]);
    expect(at("v1/configmaps")).toEqual(["delete"]);
    expect(at("apps/v1beta2/deployments")).toEqual(["delete"]);
    expect(at("v1/nodes", null)).toEqual([]);
    expect(at("apps/v1/deployments", null)).toEqual([]);
  });

  it("typed phrases: the literal words, delete skippable, force never", () => {
    expect(CONFIRM_PHRASE_DELETE).toBe("delete");
    expect(CONFIRM_PHRASE_FORCE).toBe("force delete");
    expect(requiredPhrase({ type: "delete" })).toBe("delete");
    expect(requiredPhrase({ type: "delete" }, true)).toBe("delete");
    expect(requiredPhrase({ type: "delete" }, false)).toBeNull();
    // Force delete: always the longer phrase, the skip option never applies.
    expect(requiredPhrase({ type: "forceDelete" })).toBe("force delete");
    expect(requiredPhrase({ type: "forceDelete" }, true)).toBe("force delete");
    expect(requiredPhrase({ type: "forceDelete" }, false)).toBe("force delete");
    // Scale (including 0) and restart: Confirm only, whatever the option says.
    for (const skip of [true, false]) {
      expect(requiredPhrase({ type: "scale", replicas: 0 }, skip)).toBeNull();
      expect(requiredPhrase({ type: "scale", replicas: 3 }, skip)).toBeNull();
      expect(requiredPhrase({ type: "restart" }, skip)).toBeNull();
    }
  });

  it("force delete is offered for namespaced core v1 pods only", () => {
    expect(supportsForceDelete(POD)).toBe(true);
    expect(supportsForceDelete(DEPLOY)).toBe(false);
    expect(supportsForceDelete({ ...POD, resource: "configmaps" })).toBe(false);
    expect(supportsForceDelete({ ...POD, group: "example.com" })).toBe(false);
    expect(supportsForceDelete({ ...POD, version: "v1beta1" })).toBe(false);
    expect(supportsForceDelete({ ...POD, namespace: null })).toBe(false);
  });

  it("summary and done texts", () => {
    expect(MAX_SCALE_REPLICAS).toBe(1000);
    expect(planSummary(plan({ action: { type: "forceDelete" } }), "prod")).toBe(
      "Force delete Pod web-0 in namespace shop on context prod",
    );
    expect(doneText({ action: { type: "forceDelete" }, namespace: "shop", name: "web-0" })).toBe("Deleted");

    expect(planSummary(plan(), "kind-k8x-test")).toBe("Delete Pod web-0 in namespace shop on context kind-k8x-test");
    const scale = plan({ action: { type: "scale", replicas: 5 }, kind: "Deployment", name: "api", currentReplicas: 3 });
    expect(planSummary(scale, "prod")).toBe(
      "Scale Deployment api in namespace shop on context prod from 3 to 5 replicas",
    );
    expect(planSummary({ ...scale, currentReplicas: null }, "prod")).toBe(
      "Scale Deployment api in namespace shop on context prod to 5 replicas",
    );
    expect(planSummary(plan({ action: { type: "restart" }, kind: "StatefulSet", name: "db" }), "prod")).toBe(
      "Restart StatefulSet db in namespace shop on context prod",
    );
    expect(doneText({ action: { type: "delete" }, namespace: "shop", name: "web-0" })).toBe("Deleted");
    expect(doneText({ action: { type: "scale", replicas: 2 }, namespace: "shop", name: "api" })).toBe("Scaled");
    expect(doneText({ action: { type: "restart" }, namespace: "shop", name: "api" })).toBe("Restart requested");
  });

  it("blast radius lines, in order, only when they apply", () => {
    expect(blastRadius(plan())).toEqual([]);
    expect(blastRadius(plan({ terminating: true, controller: { kind: "ReplicaSet", name: "web-7d9" } }))).toEqual([
      "Already being deleted",
      "Managed by ReplicaSet web-7d9 — it may be recreated",
    ]);
    expect(blastRadius(plan({ action: { type: "forceDelete" }, controller: { kind: "ReplicaSet", name: "rs" } }))).toEqual([
      "Managed by ReplicaSet rs — it may be recreated",
      "Grace period 0: the pod is removed immediately, without a clean shutdown",
    ]);
    expect(blastRadius(plan({ kind: "Deployment", name: "api" }))).toEqual([
      "Objects it owns are deleted too (background cascade)",
    ]);
    expect(blastRadius(plan({ action: { type: "scale", replicas: 0 }, kind: "Deployment" }))).toEqual([
      "Scaling to 0 stops every pod",
    ]);
    expect(blastRadius(plan({ action: { type: "scale", replicas: 4 }, kind: "Deployment" }))).toEqual([]);
    expect(blastRadius(plan({ action: { type: "restart" }, kind: "Deployment" }))).toEqual([
      "Pods are replaced one by one according to the rollout strategy",
    ]);
  });

  it("access reasons name the exact verb, resource and namespace", () => {
    expect(accessReason("delete", POD)).toBe("Not allowed: RBAC denies delete pods in namespace shop");
    expect(accessReason("scale", DEPLOY)).toBe("Not allowed: RBAC denies patch deployments/scale in namespace shop");
    expect(accessReason("restart", DEPLOY)).toBe("Not allowed: RBAC denies patch deployments in namespace shop");
  });
});

describe("mock mode", () => {
  it("access is allowed per actionsFor; prepare/execute need the desktop app; no IPC", async () => {
    await expect(mutationAccess("prod-eu-west", POD)).resolves.toEqual({
      delete: "allowed",
      scale: "notApplicable",
      restart: "notApplicable",
    });
    await expect(mutationAccess("prod-eu-west", DEPLOY)).resolves.toEqual({
      delete: "allowed",
      scale: "allowed",
      restart: "allowed",
    });
    await expect(prepareMutation({ clusterId: "c", target: POD, action: { type: "delete" } })).rejects.toEqual({
      kind: "invalid",
      message: MUTATION_NEEDS_DESKTOP,
    });
    await expect(executeMutation({ clusterId: "c", confirmId: "c-1" })).rejects.toEqual({
      kind: "invalid",
      message: MUTATION_NEEDS_DESKTOP,
    });
    expect(fake.calls).toEqual([]);
  });
});

describe("tauri mode", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("sends exactly the frozen arguments, returns payloads and rethrows IpcErrors verbatim", async () => {
    const access = { delete: "allowed", scale: "denied", restart: "unknown" };
    fake.reply = { status: "ok", data: access };
    await expect(mutationAccess("kind", DEPLOY)).resolves.toEqual(access);
    const p = plan({ action: { type: "scale", replicas: 2 }, kind: "Deployment", name: "api", currentReplicas: 1 });
    fake.reply = { status: "ok", data: p };
    await expect(
      prepareMutation({ clusterId: "kind", target: DEPLOY, action: { type: "scale", replicas: 2 } }),
    ).resolves.toEqual(p);
    const done = { action: { type: "scale", replicas: 2 }, namespace: "shop", name: "api" };
    fake.reply = { status: "ok", data: done };
    await expect(executeMutation({ clusterId: "kind", confirmId: "c-1" })).resolves.toEqual(done);
    expect(fake.calls).toEqual([
      { cmd: "access", args: ["kind", DEPLOY] },
      { cmd: "prepare", args: [{ clusterId: "kind", target: DEPLOY, action: { type: "scale", replicas: 2 } }] },
      { cmd: "execute", args: [{ clusterId: "kind", confirmId: "c-1" }] },
    ]);
    const err = { kind: "k8s", code: 403, reason: "Forbidden", hint: "check RBAC: delete pods" };
    fake.reply = { status: "error", error: err };
    await expect(executeMutation({ clusterId: "kind", confirmId: "c-2" })).rejects.toEqual(err);
    await expect(prepareMutation({ clusterId: "kind", target: POD, action: { type: "delete" } })).rejects.toEqual(err);
  });
});
