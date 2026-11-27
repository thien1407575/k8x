/** CS-54 54-2 implementer tests: demo drain (Blocked vs clean), rollout status/history. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetDemoWrites } from "../mock/demoWrites";
import type { DrainEvent } from "../bindings";
import { cancelDrain, executeDrain, prepareDrain, rolloutHistory, rolloutStatus } from "./workload";

const CLUSTER = "kiri-dev";
const NO_OPTIONS = { deleteEmptydirData: false, force: false, timeoutSecs: null };
const GATEWAY = { group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-gateway" };

beforeEach(() => {
  vi.stubEnv("VITE_K8X_DEMO", "1");
  resetDemoWrites();
});
afterEach(() => {
  vi.unstubAllEnvs();
  resetDemoWrites();
});

describe("demo drain", () => {
  it("clean node: evicts the controller pod, skips the DaemonSet pod, issues a ticket, runs to completion", async () => {
    const plan = await prepareDrain({ clusterId: CLUSTER, node: "node-c", options: NO_OPTIONS });
    expect(plan.blockedCount).toBe(0);
    expect(plan.evictCount).toBe(1);
    expect(plan.skipCount).toBe(1);
    expect(plan.drainId).not.toBeNull();
    const events: DrainEvent[] = [];
    const summary = await executeDrain({ clusterId: CLUSTER, drainId: plan.drainId as string }, (e) => events.push(e));
    expect(summary).toMatchObject({ state: "completed", cordoned: true });
    expect(events.map((e) => e.kind)).toEqual(["started", "cordoned", "podDone", "finished"]);
    await expect(executeDrain({ clusterId: CLUSTER, drainId: plan.drainId as string }, () => {})).rejects.toBeDefined();
  });

  it("Blocked variant: payments-db-0 blocks the drain and no ticket is issued; the emptyDir option unblocks it", async () => {
    const blocked = await prepareDrain({ clusterId: CLUSTER, node: "node-eu-1a-1", options: NO_OPTIONS });
    expect(blocked.blockedCount).toBe(1);
    expect(blocked.drainId).toBeNull();
    const ok = await prepareDrain({ clusterId: CLUSTER, node: "node-eu-1a-1", options: { ...NO_OPTIONS, deleteEmptydirData: true } });
    expect(ok.blockedCount).toBe(0);
    expect(ok.drainId).not.toBeNull();
    const events: DrainEvent[] = [];
    await executeDrain({ clusterId: CLUSTER, drainId: ok.drainId as string }, (e) => events.push(e));
    expect(events.some((e) => e.kind === "podRetrying")).toBe(true);
  });

  it("an unknown node is a not-found error; cancel has nothing to cancel", async () => {
    await expect(prepareDrain({ clusterId: CLUSTER, node: "ghost", options: NO_OPTIONS })).rejects.toMatchObject({ kind: "k8s", code: 404 });
    await expect(cancelDrain("demo-ticket-1")).resolves.toBe(false);
  });
});

describe("demo rollout", () => {
  it("payments-gateway is stalled; an unknown workload is not found", async () => {
    await expect(rolloutStatus(CLUSTER, GATEWAY)).resolves.toMatchObject({ phase: "stalled", ready: 1, desired: 3 });
    await expect(rolloutStatus(CLUSTER, { ...GATEWAY, name: "ghost" })).rejects.toMatchObject({ kind: "k8s", code: 404 });
  });

  it("history is newest first with exactly one current revision", async () => {
    const h = await rolloutHistory(CLUSTER, GATEWAY);
    expect(h.revisions.map((r) => r.revision)).toEqual([3, 2, 1]);
    expect(h.revisions.filter((r) => r.current)).toHaveLength(1);
  });
});
