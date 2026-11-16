/**
 * CS-22-4/5 acceptance — workload operations IPC adapter + pure helpers
 * (openspec/changes/cs-22-workload-ops/design.md §4.1). Planner-owned —
 * READ-ONLY for implementers. Tauri mode is simulated with
 * `window.__TAURI_INTERNALS__` + a recording `../bindings` fake. Component and
 * App-wiring tests are added at the design gate (tasks.md).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  calls: [] as Array<{ cmd: string; args: unknown[] }>,
  reply: { status: "ok", data: null } as unknown,
}));

vi.mock("../bindings", () => ({
  commands: {
    workloadOpsAccess: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "access", args });
      return fake.reply;
    },
    workloadRolloutStatus: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "status", args });
      return fake.reply;
    },
    workloadRolloutHistory: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "history", args });
      return fake.reply;
    },
    nodeDrainPrepare: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "drainPrepare", args });
      return fake.reply;
    },
    nodeDrainCancel: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "drainCancel", args });
      return fake.reply;
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
  },
}));

import {
  CONFIRM_PHRASE_DRAIN,
  CONFIRM_PHRASE_FORCE_DRAIN,
  DRAIN_MAX_TIMEOUT_SECS,
  WORKLOAD_NEEDS_DESKTOP,
  cancelDrain,
  cordonSummary,
  drainBlockerHints,
  drainPodLine,
  drainSummaryText,
  nodeTarget,
  opsAccess,
  opsAccessReason,
  opsActionsFor,
  prepareDrain,
  requiredDrainPhrase,
  requiredOpsPhrase,
  revisionLabel,
  rolloutBadge,
  rolloutHistory,
  rolloutStatus,
  rolloutSupported,
  undoSummary,
  type DrainOptions,
  type DrainPlan,
  type DrainPodPlan,
  type DrainSummary,
  type ResourceRef,
  type RolloutRevision,
  type RolloutStatus,
} from "./workload";

const DEPLOY: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "shop", name: "api" };
const POD: ResourceRef = { group: "", version: "v1", resource: "pods", namespace: "shop", name: "web-0" };
const NODE: ResourceRef = { group: "", version: "v1", resource: "nodes", namespace: null, name: "n1" };
const NO_OPTS: DrainOptions = { deleteEmptydirData: false, force: false, timeoutSecs: null };

beforeEach(() => {
  fake.calls.length = 0;
  fake.reply = { status: "ok", data: null };
});

function status(over: Partial<RolloutStatus> = {}): RolloutStatus {
  return {
    phase: "complete",
    message: "successfully rolled out",
    generation: 3,
    observedGeneration: 3,
    desired: 3,
    updated: 3,
    ready: 3,
    available: 3,
    ...over,
  };
}

function pod(over: Partial<DrainPodPlan>): DrainPodPlan {
  return { namespace: "shop", name: "web-0", disposition: "evict", pdb: "allowed", ...over };
}

function summary(over: Partial<DrainSummary>): DrainSummary {
  return { state: "completed", cordoned: true, results: [], ...over };
}

const result = (name: string, outcome: DrainSummary["results"][number]["outcome"]) => ({
  namespace: "shop",
  name,
  outcome,
  attempts: 1,
});

describe("pure helpers", () => {
  it("nodeTarget builds the cluster-scoped core v1 node ref", () => {
    expect(nodeTarget("n1")).toEqual(NODE);
  });

  it("rolloutSupported and opsActionsFor mirror the backend matrices", () => {
    expect(rolloutSupported(DEPLOY)).toBe(true);
    expect(rolloutSupported({ ...DEPLOY, resource: "statefulsets" })).toBe(true);
    expect(rolloutSupported({ ...DEPLOY, resource: "daemonsets" })).toBe(true);
    expect(rolloutSupported({ ...DEPLOY, resource: "replicasets" })).toBe(false);
    expect(rolloutSupported({ ...DEPLOY, group: "extensions", version: "v1beta1" })).toBe(false);
    expect(rolloutSupported({ ...DEPLOY, namespace: null })).toBe(false);
    expect(rolloutSupported(POD)).toBe(false);

    expect(opsActionsFor(DEPLOY)).toEqual(["undo"]);
    expect(opsActionsFor(POD)).toEqual([]);
    expect(opsActionsFor({ ...DEPLOY, resource: "replicasets" })).toEqual([]);
    // Nodes: the offered toggle follows `spec.unschedulable`; unknown offers both.
    expect(opsActionsFor(NODE, false)).toEqual(["cordon", "drain"]);
    expect(opsActionsFor(NODE, true)).toEqual(["uncordon", "drain"]);
    expect(opsActionsFor(NODE, null)).toEqual(["cordon", "uncordon", "drain"]);
    expect(opsActionsFor(NODE)).toEqual(["cordon", "uncordon", "drain"]);
    expect(opsActionsFor({ ...NODE, resource: "namespaces" })).toEqual([]);
    expect(opsActionsFor({ ...NODE, namespace: "shop" })).toEqual([]);
  });

  it("typed phrases: drain always typed, risk options escalate, cordon/uncordon/undo need Confirm only", () => {
    expect(CONFIRM_PHRASE_DRAIN).toBe("drain");
    expect(CONFIRM_PHRASE_FORCE_DRAIN).toBe("force drain");
    expect(DRAIN_MAX_TIMEOUT_SECS).toBe(1800);
    expect(requiredDrainPhrase(NO_OPTS)).toBe("drain");
    expect(requiredDrainPhrase({ ...NO_OPTS, timeoutSecs: 60 })).toBe("drain");
    expect(requiredDrainPhrase({ ...NO_OPTS, force: true })).toBe("force drain");
    expect(requiredDrainPhrase({ ...NO_OPTS, deleteEmptydirData: true })).toBe("force drain");
    expect(requiredDrainPhrase({ deleteEmptydirData: true, force: true, timeoutSecs: null })).toBe("force drain");
    expect(requiredOpsPhrase({ type: "undo" })).toBeNull();
    expect(requiredOpsPhrase({ type: "cordon" })).toBeNull();
    expect(requiredOpsPhrase({ type: "uncordon" })).toBeNull();
  });

  it("summaries name the action, object and context as plain text", () => {
    const rev: RolloutRevision = { revision: 2, created: null, images: ["api:2", "side:1"], changeCause: null, current: false };
    expect(undoSummary(DEPLOY, "Deployment", rev, "kind-dev")).toBe(
      "Undo Deployment api in namespace shop on context kind-dev to revision 2 (api:2, side:1)",
    );
    expect(undoSummary(DEPLOY, "Deployment", { ...rev, images: [] }, "kind-dev")).toBe(
      "Undo Deployment api in namespace shop on context kind-dev to revision 2",
    );
    expect(cordonSummary("cordon", "n1", "kind-dev")).toBe("Cordon node n1 on context kind-dev");
    expect(cordonSummary("uncordon", "n1", "kind-dev")).toBe("Uncordon node n1 on context kind-dev");
  });

  it("rolloutBadge and revisionLabel", () => {
    expect(rolloutBadge(status())).toEqual({ tone: "ok", label: "Rolled out" });
    expect(rolloutBadge(status({ phase: "inProgress", message: "1 of 3 replicas updated" }))).toEqual({
      tone: "progress",
      label: "Rolling out: 1 of 3 replicas updated",
    });
    expect(rolloutBadge(status({ phase: "stalled", message: "progress deadline exceeded" }))).toEqual({
      tone: "warn",
      label: "Stalled: progress deadline exceeded",
    });
    expect(rolloutBadge(status({ phase: "paused" }))).toEqual({ tone: "warn", label: "Paused" });
    expect(rolloutBadge(status({ phase: "notTracked" }))).toEqual({ tone: "muted", label: "Not tracked (OnDelete)" });

    const rev: RolloutRevision = { revision: 3, created: "2026-11-01T10:00:00Z", images: ["api:3", "side:1"], changeCause: "bump", current: true };
    expect(revisionLabel(rev)).toBe("#3 api:3, side:1 — bump (current)");
    expect(revisionLabel({ ...rev, changeCause: null, current: false })).toBe("#3 api:3, side:1");
    expect(revisionLabel({ ...rev, images: [], changeCause: null, current: false })).toBe("#3");
  });

  it("drain preview lines and blocker hints", () => {
    expect(drainPodLine(pod({}))).toBe("shop/web-0 — will be evicted");
    expect(drainPodLine(pod({ pdb: "blocked" }))).toBe(
      "shop/web-0 — will be evicted (a PodDisruptionBudget blocks it right now; k8x retries)",
    );
    expect(drainPodLine(pod({ pdb: "unknown" }))).toBe("shop/web-0 — will be evicted");
    expect(drainPodLine(pod({ namespace: "kube-system", name: "ds-x", disposition: "skipDaemonSet", pdb: "notChecked" }))).toBe(
      "kube-system/ds-x — skipped (DaemonSet pod)",
    );
    expect(drainPodLine(pod({ disposition: "skipMirror", pdb: "notChecked" }))).toBe("shop/web-0 — skipped (static pod)");
    expect(drainPodLine(pod({ disposition: "skipTerminating", pdb: "notChecked" }))).toBe(
      "shop/web-0 — skipped (already terminating)",
    );
    expect(drainPodLine(pod({ name: "bare", disposition: "blockedUnmanaged", pdb: "notChecked" }))).toBe(
      "shop/bare — blocked (not managed by a controller; needs Force)",
    );
    expect(drainPodLine(pod({ name: "cache-0", disposition: "blockedEmptyDir", pdb: "notChecked" }))).toBe(
      "shop/cache-0 — blocked (uses emptyDir; needs Delete emptyDir data)",
    );

    const plan: DrainPlan = {
      drainId: null,
      node: "n1",
      alreadyCordoned: false,
      pods: [
        pod({ name: "web-0" }),
        pod({ name: "bare", disposition: "blockedUnmanaged", pdb: "notChecked" }),
        pod({ name: "cache-0", disposition: "blockedEmptyDir", pdb: "notChecked" }),
      ],
      evictCount: 1,
      skipCount: 0,
      blockedCount: 2,
      options: NO_OPTS,
      expiresInSecs: 300,
    };
    expect(drainBlockerHints(plan)).toEqual([
      'shop/bare is not managed by a controller — enable "Force" to evict it (it will not be recreated)',
      'shop/cache-0 uses emptyDir — enable "Delete emptyDir data" to evict it (its data is lost)',
    ]);
    expect(drainBlockerHints({ ...plan, pods: [pod({})], blockedCount: 0 })).toEqual([]);
  });

  it("drain summaries always say the node stays cordoned", () => {
    const done = summary({ results: [result("a", "evicted"), result("b", "gone")] });
    expect(drainSummaryText(done)).toBe("Drain complete: 2 pods evicted. Node stays cordoned.");
    expect(drainSummaryText(summary({ results: [result("a", "evicted")] }))).toBe(
      "Drain complete: 1 pod evicted. Node stays cordoned.",
    );
    const rest = [result("a", "evicted"), result("b", "blocked"), result("c", "notAttempted")];
    expect(drainSummaryText(summary({ state: "incomplete", results: rest }))).toBe(
      "Drain incomplete: 1 evicted, 2 not evicted. Node stays cordoned.",
    );
    expect(drainSummaryText(summary({ state: "cancelled", results: rest }))).toBe(
      "Drain cancelled: 1 evicted, 2 not evicted. Node stays cordoned.",
    );
    expect(drainSummaryText(summary({ state: "timedOut", results: rest }))).toBe(
      "Drain timed out: 1 evicted, 2 not evicted. Node stays cordoned.",
    );
    expect(drainSummaryText(summary({ state: "aborted", results: rest }))).toBe(
      "Drain aborted: 1 evicted, 2 not evicted. Node stays cordoned.",
    );
    expect(drainSummaryText(summary({ state: "aborted", cordoned: false, results: [result("a", "notAttempted")] }))).toBe(
      "Drain aborted: the node could not be cordoned. Nothing was evicted.",
    );
  });

  it("opsAccessReason names the verbs RBAC denies", () => {
    expect(opsAccessReason("undo", DEPLOY)).toBe("Not allowed: RBAC denies patch deployments in namespace shop");
    expect(opsAccessReason("cordon", NODE)).toBe("Not allowed: RBAC denies patch nodes");
    expect(opsAccessReason("uncordon", NODE)).toBe("Not allowed: RBAC denies patch nodes");
    expect(opsAccessReason("drain", NODE)).toBe("Not allowed: RBAC denies patch nodes, list pods, create pods/eviction");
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
    const access = { undo: "notApplicable", cordon: "allowed", drain: "denied" };
    fake.reply = { status: "ok", data: access };
    await expect(opsAccess("kind", NODE)).resolves.toEqual(access);
    expect(fake.calls.at(-1)).toEqual({ cmd: "access", args: ["kind", NODE] });

    fake.reply = { status: "ok", data: status() };
    await expect(rolloutStatus("kind", DEPLOY)).resolves.toEqual(status());
    expect(fake.calls.at(-1)).toEqual({ cmd: "status", args: ["kind", DEPLOY] });

    fake.reply = { status: "ok", data: { revisions: [], truncated: false } };
    await expect(rolloutHistory("kind", DEPLOY)).resolves.toEqual({ revisions: [], truncated: false });
    expect(fake.calls.at(-1)).toEqual({ cmd: "history", args: ["kind", DEPLOY] });

    const plan = { drainId: "d-1", node: "n1", pods: [] };
    fake.reply = { status: "ok", data: plan };
    const options: DrainOptions = { deleteEmptydirData: false, force: true, timeoutSecs: 60 };
    await expect(prepareDrain({ clusterId: "kind", node: "n1", options })).resolves.toEqual(plan);
    // Exactly {clusterId, node, options}: never a context, kubeconfig or namespace.
    expect(fake.calls.at(-1)).toEqual({ cmd: "drainPrepare", args: [{ clusterId: "kind", node: "n1", options }] });

    fake.reply = { status: "ok", data: true };
    await expect(cancelDrain("d-1")).resolves.toBe(true);
    expect(fake.calls.at(-1)).toEqual({ cmd: "drainCancel", args: ["d-1"] });

    const error = { kind: "k8s", code: "forbidden", message: "forbidden", hint: "needs patch nodes" };
    fake.reply = { status: "error", error };
    await expect(rolloutStatus("kind", DEPLOY)).rejects.toEqual(error);
    await expect(prepareDrain({ clusterId: "kind", node: "n1", options: NO_OPTS })).rejects.toEqual(error);
  });
});

describe("mock mode (no Tauri)", () => {
  it("ops access mirrors opsActionsFor and every other call rejects without IPC", async () => {
    await expect(opsAccess("kind", NODE)).resolves.toEqual({ undo: "notApplicable", cordon: "allowed", drain: "allowed" });
    await expect(opsAccess("kind", DEPLOY)).resolves.toEqual({ undo: "allowed", cordon: "notApplicable", drain: "notApplicable" });
    await expect(opsAccess("kind", POD)).resolves.toEqual({
      undo: "notApplicable",
      cordon: "notApplicable",
      drain: "notApplicable",
    });
    const refusal = { kind: "invalid", message: WORKLOAD_NEEDS_DESKTOP };
    await expect(rolloutStatus("kind", DEPLOY)).rejects.toEqual(refusal);
    await expect(rolloutHistory("kind", DEPLOY)).rejects.toEqual(refusal);
    await expect(prepareDrain({ clusterId: "kind", node: "n1", options: NO_OPTS })).rejects.toEqual(refusal);
    await expect(cancelDrain("d-1")).rejects.toEqual(refusal);
    expect(fake.calls).toEqual([]);
  });
});
