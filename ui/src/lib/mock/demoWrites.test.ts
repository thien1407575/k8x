/** CS-54 54-2 implementer tests: demo ticket map (TTL, single use), mutation incl. cordon, apply split. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeMutation, prepareMutation } from "../mutation/mutation";
import { nodeTarget, opsActionsFor } from "../workload/workload";
import { DEMO_TICKET_TTL_SECS, demoManifestApply, demoManifestDryRun, resetDemoWrites, setDemoWritesClock } from "./demoWrites";

const CLUSTER = "kiri-dev";
const DEPLOY = { group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-gateway" };

let now = 0;
beforeEach(() => {
  vi.stubEnv("VITE_K8X_DEMO", "1");
  now = 1_000;
  setDemoWritesClock(() => now);
  resetDemoWrites();
});
afterEach(() => {
  vi.unstubAllEnvs();
  setDemoWritesClock(null);
  resetDemoWrites();
});

describe("demo tickets", () => {
  it("a ticket expires after the TTL and is then unusable", async () => {
    const plan = await prepareMutation({ clusterId: CLUSTER, target: DEPLOY, action: { type: "restart" } });
    expect(plan.expiresInSecs).toBe(DEMO_TICKET_TTL_SECS);
    now += DEMO_TICKET_TTL_SECS * 1000 + 1;
    await expect(executeMutation({ clusterId: CLUSTER, confirmId: plan.confirmId })).rejects.toMatchObject({ kind: "invalid" });
  });

  it("a ticket still works at the TTL boundary, exactly once", async () => {
    const plan = await prepareMutation({ clusterId: CLUSTER, target: DEPLOY, action: { type: "restart" } });
    now += DEMO_TICKET_TTL_SECS * 1000;
    await expect(executeMutation({ clusterId: CLUSTER, confirmId: plan.confirmId })).resolves.toMatchObject({ name: "payments-gateway" });
    await expect(executeMutation({ clusterId: CLUSTER, confirmId: plan.confirmId })).rejects.toBeDefined();
  });

  it("a mutation ticket cannot be used as an apply ticket", async () => {
    const plan = await prepareMutation({ clusterId: CLUSTER, target: DEPLOY, action: { type: "restart" } });
    expect(() => demoManifestApply({ clusterId: CLUSTER, confirmId: plan.confirmId })).toThrow();
    // the wrong-kind attempt spent it
    await expect(executeMutation({ clusterId: CLUSTER, confirmId: plan.confirmId })).rejects.toBeDefined();
  });
});

describe("demo cordon / uncordon on a Node target", () => {
  it("cordon prepares and executes for a node (namespace null); the done action is cordon", async () => {
    const target = nodeTarget("node-eu-1a-1");
    const plan = await prepareMutation({ clusterId: CLUSTER, target, action: { type: "cordon" } });
    expect(plan.kind).toBe("Node");
    expect(plan.currentReplicas).toBeNull();
    const done = await executeMutation({ clusterId: CLUSTER, confirmId: plan.confirmId });
    expect(done).toMatchObject({ action: { type: "cordon" }, name: "node-eu-1a-1" });
  });

  it("cordon on a non-node is refused as invalid, scale on a node as well", async () => {
    await expect(prepareMutation({ clusterId: CLUSTER, target: DEPLOY, action: { type: "cordon" } })).rejects.toMatchObject({ kind: "invalid" });
    await expect(prepareMutation({ clusterId: CLUSTER, target: nodeTarget("node-c"), action: { type: "scale", replicas: 1 } })).rejects.toMatchObject({ kind: "invalid" });
  });

  it("the cordon state drives opsActionsFor: cordoned node-c offers uncordon, a schedulable node offers cordon", () => {
    expect(opsActionsFor(nodeTarget("node-c"), true)).toEqual(["uncordon", "drain"]);
    expect(opsActionsFor(nodeTarget("node-eu-1a-1"), false)).toEqual(["cordon", "drain"]);
  });
});

describe("demo multi-document dry-run", () => {
  const doc = (name: string, kind = "ConfigMap"): string =>
    `apiVersion: v1\nkind: ${kind}\nmetadata:\n  name: ${name}\n  namespace: payments\n`;

  it("splits on --- and applies every document", () => {
    const dry = demoManifestDryRun({ clusterId: CLUSTER, text: `${doc("a")}---\n${doc("b")}`, defaultNamespace: "payments", force: false });
    expect(dry.documents.map((d) => d.name)).toEqual(["a", "b"]);
    expect(dry.documents[1]?.startLine).toBe(7);
    expect(dry.canApply).toBe(true);
    expect(demoManifestApply({ clusterId: CLUSTER, confirmId: dry.confirmId as string })).toMatchObject({ applied: 2, failed: 0 });
  });

  it("an invalid document blocks apply and issues no ticket", () => {
    const dry = demoManifestDryRun({ clusterId: CLUSTER, text: `${doc("a")}---\nkind: ConfigMap\nmetadata:\n  name: x\n`, defaultNamespace: "payments", force: false });
    expect(dry.canApply).toBe(false);
    expect(dry.confirmId).toBeNull();
    expect(dry.documents[1]?.outcome).toEqual({ state: "invalid", reason: "missingApiVersion" });
  });

  it("a Secret is refused and empty text yields nothing", () => {
    const secret = demoManifestDryRun({ clusterId: CLUSTER, text: doc("s", "Secret"), defaultNamespace: "payments", force: false });
    expect(secret.documents[0]?.outcome).toEqual({ state: "refused", reason: "secret" });
    expect(secret.canApply).toBe(false);
    expect(demoManifestDryRun({ clusterId: CLUSTER, text: "# nothing\n---\n", defaultNamespace: "payments", force: false })).toMatchObject({ documents: [], canApply: false, confirmId: null });
  });
});
