/**
 * CS-54 acceptance (planner-owned, READ-ONLY) — demo success paths for the
 * write adapters. Every success mock is gated on `isMockMode() &&
 * VITE_K8X_DEMO`: plain mock mode (all other tests) must keep rejecting with
 * the `*_NEEDS_DESKTOP` messages, and a Tauri build must never fake a result,
 * even with the demo flag set (guards below pass today and must stay green).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands } from "../bindings";
import { manifestDocsApply, manifestDocsDryRun } from "../api";
import { MUTATION_NEEDS_DESKTOP, executeMutation, prepareMutation } from "../mutation/mutation";
import { PORT_FORWARD_NEEDS_DESKTOP, startPortForward } from "../portForward/portForward";
import { TERMINAL_NEEDS_DESKTOP, openTerminal } from "../terminal/ipc";

const CLUSTER = "kind-k8x-test";
const DEPLOY = { group: "apps", version: "v1", resource: "deployments", namespace: "payments", name: "payments-gateway" };

beforeEach(() => {
  vi.stubEnv("VITE_K8X_DEMO", "1");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

describe("CS-54 demo mutation: prepare -> single-use confirm -> done", () => {
  it("scale: prepare returns a plan from the fixture, execute succeeds once, then the ticket is spent", async () => {
    const plan = await prepareMutation({ clusterId: CLUSTER, target: DEPLOY, action: { type: "scale", replicas: 5 } });
    expect(plan.confirmId.length).toBeGreaterThan(0);
    expect(plan.kind).toBe("Deployment");
    expect(plan.name).toBe("payments-gateway");
    expect(plan.currentReplicas).toBe(3);
    const done = await executeMutation({ clusterId: CLUSTER, confirmId: plan.confirmId });
    expect(done).toMatchObject({ action: { type: "scale", replicas: 5 }, namespace: "payments", name: "payments-gateway" });
    await expect(executeMutation({ clusterId: CLUSTER, confirmId: plan.confirmId })).rejects.toBeDefined();
  });

  it("an unknown confirmId is rejected, never accepted", async () => {
    await expect(executeMutation({ clusterId: CLUSTER, confirmId: "not-a-ticket" })).rejects.toBeDefined();
  });

  it("an object that is not a demo row is rejected at prepare as not-found, not as needs-desktop", async () => {
    const err = await prepareMutation({ clusterId: CLUSTER, target: { ...DEPLOY, name: "ghost" }, action: { type: "restart" } }).then(
      () => null,
      (e: unknown) => e as { message?: string },
    );
    expect(err).not.toBeNull();
    expect(err?.message).not.toBe(MUTATION_NEEDS_DESKTOP);
  });

  it("guard: without the demo flag prepare still rejects with MUTATION_NEEDS_DESKTOP", async () => {
    vi.unstubAllEnvs();
    await expect(
      prepareMutation({ clusterId: CLUSTER, target: DEPLOY, action: { type: "restart" } }),
    ).rejects.toMatchObject({ kind: "invalid", message: MUTATION_NEEDS_DESKTOP });
  });

  it("guard: a Tauri build with the demo flag reaches real IPC and never fakes a plan", async () => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    const spy = vi
      .spyOn(commands, "resourceMutationPrepare")
      .mockResolvedValue({ status: "error", error: { kind: "invalid", message: "real backend" } } as never);
    await expect(
      prepareMutation({ clusterId: CLUSTER, target: DEPLOY, action: { type: "restart" } }),
    ).rejects.toMatchObject({ message: "real backend" });
    expect(spy).toHaveBeenCalledTimes(1);
  });
});

describe("CS-54 demo apply: dry-run -> confirm -> apply", () => {
  const YAML = "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: demo-cm\n  namespace: payments\ndata:\n  mode: demo\n";

  it("dry-run reports the document ready with a confirmId; apply reports it applied once", async () => {
    const dry = await manifestDocsDryRun({ clusterId: CLUSTER, text: YAML, defaultNamespace: "payments", force: false });
    expect(dry.documents).toHaveLength(1);
    expect(dry.canApply).toBe(true);
    expect(typeof dry.confirmId).toBe("string");
    const done = await manifestDocsApply({ clusterId: CLUSTER, confirmId: dry.confirmId as string });
    expect(done).toMatchObject({ applied: 1, failed: 0 });
    await expect(manifestDocsApply({ clusterId: CLUSTER, confirmId: dry.confirmId as string })).rejects.toBeDefined();
  });

  it("guard: without the demo flag dry-run keeps reporting no documents", async () => {
    vi.unstubAllEnvs();
    const dry = await manifestDocsDryRun({ clusterId: CLUSTER, text: YAML, defaultNamespace: "payments", force: false });
    expect(dry).toMatchObject({ documents: [], canApply: false, confirmId: null });
  });
});

describe("CS-54 demo port-forward", () => {
  it("starts a demo forward on 127.0.0.1 and stops cleanly", async () => {
    const onEnded = vi.fn();
    const h = await startPortForward(
      { clusterId: CLUSTER, namespace: "payments", pod: "payments-gateway-7d9f6-2xkq8", remotePort: 8443, localPort: 0 },
      onEnded,
    );
    expect(h.info.localPort).toBeGreaterThanOrEqual(1024);
    expect(h.info.localAddress).toBe(`127.0.0.1:${h.info.localPort}`);
    await h.stop();
    await h.stop();
    expect(onEnded).not.toHaveBeenCalled();
  });

  it("guard: without the demo flag start rejects with PORT_FORWARD_NEEDS_DESKTOP", async () => {
    vi.unstubAllEnvs();
    await expect(
      startPortForward({ clusterId: CLUSTER, namespace: "payments", pod: "p", remotePort: 80, localPort: 0 }, () => {}),
    ).rejects.toThrow(PORT_FORWARD_NEEDS_DESKTOP);
  });
});

describe("CS-54 demo terminal", () => {
  it("opens a session whose output is clearly labelled as a demo; nothing runs", async () => {
    const events: Array<{ type: string; data?: string }> = [];
    const s = await openTerminal({ contextName: "kiri-dev", namespace: "payments", cols: 80, rows: 24 }, (e) =>
      events.push(e as { type: string; data?: string }),
    );
    await vi.waitFor(() => expect(events.some((e) => e.type === "output")).toBe(true));
    expect(events.filter((e) => e.type === "output").map((e) => e.data).join("")).toMatch(/demo/i);
    await s.write("kubectl delete ns payments\r");
    await s.close();
  });

  it("guard: without the demo flag openTerminal rejects with TERMINAL_NEEDS_DESKTOP", async () => {
    vi.unstubAllEnvs();
    await expect(openTerminal({ contextName: "x", namespace: null, cols: 80, rows: 24 }, () => {})).rejects.toThrow(
      TERMINAL_NEEDS_DESKTOP,
    );
  });
});
