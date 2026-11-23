/**
 * CS-22-4 acceptance — workload operations wired into the shell
 * (openspec/changes/cs-22-workload-ops/design.md §4.2 + D12, ui-ux.md §1–§4).
 * Planner-owned — READ-ONLY for implementers (the 22-4 worker implements the
 * registry entries + App handlers/modal wiring until this passes).
 *
 *   (a) `resource.rolloutUndo` (palette) opens the rollout panel for the target
 *       with the WINDOW's cluster; nothing is prepared until an "Undo to"
 *       button is used;
 *   (b) "Undo to revision n" opens the CS-12 confirm shell: prepare for the
 *       window's cluster, Confirm-only (no typed phrase), execute = ticket id;
 *   (c) `resource.cordon` / `resource.uncordon` open the Cordon/Uncordon
 *       dialog for the named node and the WINDOW's cluster (Confirm-only);
 *   (d) RBAC-denied undo ⇒ the panel's "Undo to" buttons are disabled with the
 *       static reason and nothing opens;
 *   (e) the handlers return `unavailable`/`failed` and open nothing with no
 *       cluster, a stale tab, or an unsupported target; the panel and dialogs
 *       close when the window switches cluster.
 *
 * `resource.drain` has no App behaviour in 22-4 (DrainDialog is slice 22-5) —
 * not pinned here. Harness = components/mutation/AppWiring.test.tsx.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { CommandRegistry, DispatchResult } from "./lib/commands/registry";
import type { WhenContext } from "./lib/commands/when";
import type { ExecuteArgs, MutationPlan, PrepareArgs, ResourceRef } from "./lib/mutation/mutation";
import type { OpsAccess, RolloutHistory, RolloutStatus } from "./lib/workload/workload";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  registry: null as unknown,
  prepares: [] as unknown[],
  executes: [] as unknown[],
  opsAccessCalls: [] as unknown[],
  historyCalls: [] as unknown[],
  undoAccess: "allowed" as string,
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
  };
});

vi.mock("./lib/commands/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/commands/registry")>();
  return {
    ...actual,
    createCommandRegistry: (...args: Parameters<typeof actual.createCommandRegistry>) => {
      const registry = actual.createCommandRegistry(...args);
      fake.registry = registry;
      return registry;
    },
  };
});

vi.mock("./lib/mutation/mutation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/mutation/mutation")>();
  return {
    ...actual,
    mutationAccess: async (_clusterId: string, target: ResourceRef) => {
      const applicable = actual.actionsFor(target);
      return {
        delete: applicable.includes("delete") ? "allowed" : "notApplicable",
        scale: applicable.includes("scale") ? "allowed" : "notApplicable",
        restart: applicable.includes("restart") ? "allowed" : "notApplicable",
      };
    },
    prepareMutation: async (args: PrepareArgs): Promise<MutationPlan> => {
      fake.prepares.push(args);
      return {
        confirmId: `c-${fake.prepares.length}`,
        action: args.action,
        kind: args.target.resource === "nodes" ? "Node" : "Deployment",
        namespace: args.target.namespace ?? "",
        name: args.target.name,
        controller: null,
        currentReplicas: null,
        terminating: false,
        expiresInSecs: 120,
      };
    },
    executeMutation: async (args: ExecuteArgs) => {
      fake.executes.push(args);
      return { action: { type: "cordon" as const }, namespace: "", name: "node-a.example.com" };
    },
  };
});

vi.mock("./lib/workload/workload", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/workload/workload")>();
  return {
    ...actual,
    opsAccess: async (clusterId: string, target: ResourceRef): Promise<OpsAccess> => {
      fake.opsAccessCalls.push({ clusterId, target });
      return {
        undo: fake.undoAccess as OpsAccess["undo"],
        cordon: "allowed",
        drain: "allowed",
      };
    },
    rolloutStatus: async (): Promise<RolloutStatus> => ({
      phase: "complete",
      message: "",
      generation: 4,
      observedGeneration: 4,
      desired: 3,
      updated: 3,
      ready: 3,
      available: 3,
    }),
    rolloutHistory: async (clusterId: string, target: ResourceRef): Promise<RolloutHistory> => {
      fake.historyCalls.push({ clusterId, target });
      return {
        revisions: [
          { revision: 4, created: "2026-11-16T09:12:00Z", images: ["reg.example/shop/api:1.8.2"], changeCause: null, current: true },
          { revision: 3, created: "2026-11-12T14:03:00Z", images: ["reg.example/shop/api:1.8.1"], changeCause: null, current: false },
        ],
        truncated: false,
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const POD = MOCK_PODS[1];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map((r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r })),
    { op: "resyncDone" },
  ];
  const status: WatchStatus = { state: "live" };
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas,
      status,
    }),
  );
}

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD]);
  await screen.findByText(POD.name);
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const tabsIn = (z: "main" | "bottom" | "right") => within(zone(z)).queryAllByRole("tab");

function dispatch(id: string, args: Record<string, unknown>, ctx: WhenContext = { clusterConnected: true }): DispatchResult {
  const registry = fake.registry as CommandRegistry | null;
  if (registry === null) throw new Error("registry not captured");
  let result: DispatchResult | null = null;
  act(() => {
    result = registry.dispatch({ id, args, source: "palette" }, ctx);
  });
  if (result === null) throw new Error("no dispatch result");
  return result;
}

const DEPLOY = { gvr: "apps/v1/deployments", namespace: "checkout", name: "checkout-api" };
const DEPLOY_REF = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "checkout-api" };
const NODE = "node-a.example.com";
const NODE_REF = { group: "", version: "v1", resource: "nodes", namespace: null, name: NODE };

beforeEach(() => {
  // pin the keepTabs policy (switch in place), as AppWiring.test.tsx
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.registry = null;
  fake.prepares.length = 0;
  fake.executes.length = 0;
  fake.opsAccessCalls.length = 0;
  fake.historyCalls.length = 0;
  fake.undoAccess = "allowed";
});

describe("App — workload operations wiring (CS-22-4)", () => {
  it("(a) resource.rolloutUndo opens the rollout panel for the target on the window's cluster; nothing is prepared", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(dispatch("resource.rolloutUndo", DEPLOY)).toMatchObject({ ok: true });
    const panel = await screen.findByTestId("rollout-panel");
    expect(panel.textContent).toContain("checkout-api");
    await waitFor(() => expect(fake.historyCalls).toEqual([{ clusterId: "prod-eu-west", target: DEPLOY_REF }]));
    await within(panel).findByTestId("rollout-undo-3");
    expect(within(panel).queryByTestId("rollout-undo-4")).toBeNull(); // current revision: no button
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    fireEvent.click(within(panel).getByTestId("rollout-close"));
    await waitFor(() => expect(screen.queryByTestId("rollout-panel")).toBeNull());
  });

  it("(b) Undo to revision 3 opens the Confirm-only dialog for the window's cluster; execute carries only the ticket", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(dispatch("resource.rolloutUndo", DEPLOY)).toMatchObject({ ok: true });
    const undo = (await screen.findByTestId("rollout-undo-3")) as HTMLButtonElement;
    await waitFor(() => expect(undo.disabled).toBe(false));
    fireEvent.click(undo);
    const dialog = await screen.findByTestId("mutation-dialog");
    await waitFor(() =>
      expect(fake.prepares).toEqual([
        { clusterId: "prod-eu-west", target: DEPLOY_REF, action: { type: "undo", revision: 3 } },
      ]),
    );
    const summary = await within(dialog).findByTestId("mutation-summary");
    expect(summary.textContent).toBe(
      "Undo Deployment checkout-api in namespace checkout on context prod-eu-west to revision 3 (reg.example/shop/api:1.8.1)",
    );
    expect(within(dialog).queryByTestId("mutation-confirm-phrase")).toBeNull();
    const ok = within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;
    await waitFor(() => expect(ok.disabled).toBe(false));
    expect(fake.executes).toEqual([]);
    fireEvent.click(ok);
    await waitFor(() => expect(fake.executes).toEqual([{ clusterId: "prod-eu-west", confirmId: "c-1" }]));
  });

  it("(c) resource.cordon / resource.uncordon open the node dialog for the named node and the window's cluster", async () => {
    render(<App />);
    await connectTo("prod-eu-west");

    expect(dispatch("resource.cordon", { name: NODE })).toMatchObject({ ok: true });
    let dialog = await screen.findByTestId("mutation-dialog");
    await waitFor(() =>
      expect(fake.prepares).toEqual([{ clusterId: "prod-eu-west", target: NODE_REF, action: { type: "cordon" } }]),
    );
    expect((await within(dialog).findByTestId("mutation-summary")).textContent).toBe(
      `Cordon node ${NODE} on context prod-eu-west`,
    );
    expect(within(dialog).queryByTestId("mutation-confirm-phrase")).toBeNull();
    const ok = within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;
    await waitFor(() => expect(ok.disabled).toBe(false));
    expect(fake.executes).toEqual([]);
    fireEvent.click(ok);
    await waitFor(() => expect(fake.executes).toEqual([{ clusterId: "prod-eu-west", confirmId: "c-1" }]));
    fireEvent.click(await within(dialog).findByTestId("mutation-close"));
    await waitFor(() => expect(screen.queryByTestId("mutation-dialog")).toBeNull());

    fake.prepares.length = 0;
    expect(dispatch("resource.uncordon", { name: NODE })).toMatchObject({ ok: true });
    dialog = await screen.findByTestId("mutation-dialog");
    await waitFor(() =>
      expect(fake.prepares).toEqual([{ clusterId: "prod-eu-west", target: NODE_REF, action: { type: "uncordon" } }]),
    );
    expect((await within(dialog).findByTestId("mutation-summary")).textContent).toBe(
      `Uncordon node ${NODE} on context prod-eu-west`,
    );
  });

  it("(d) RBAC-denied undo: the panel explains it and its Undo to buttons are disabled; no dialog, no prepare", async () => {
    fake.undoAccess = "denied";
    render(<App />);
    await connectTo("prod-eu-west");
    expect(dispatch("resource.rolloutUndo", DEPLOY)).toMatchObject({ ok: true });
    const panel = await screen.findByTestId("rollout-panel");
    const reason = await within(panel).findByTestId("rollout-undo-denied");
    expect(reason.textContent).toBe("Not allowed: RBAC denies patch deployments in namespace checkout");
    const undo = (await within(panel).findByTestId("rollout-undo-3")) as HTMLButtonElement;
    expect(undo.disabled).toBe(true);
    fireEvent.click(undo);
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
  });

  it("(e) handlers refuse with no cluster, a stale tab or an unsupported target; panel + dialogs close on a cluster switch", async () => {
    render(<App />);
    // No cluster connected (defence in depth even though the dispatch context claims connected).
    expect(dispatch("resource.rolloutUndo", DEPLOY)).toMatchObject({ ok: false, code: "unavailable" });
    expect(dispatch("resource.cordon", { name: NODE })).toMatchObject({ ok: false, code: "unavailable" });
    expect(dispatch("resource.uncordon", { name: NODE })).toMatchObject({ ok: false, code: "unavailable" });
    expect(screen.queryByTestId("rollout-panel")).toBeNull();
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();

    await connectTo("prod-eu-west");
    // Unsupported target (a Pod has no rollout) ⇒ failed, nothing opens.
    expect(dispatch("resource.rolloutUndo", { gvr: "v1/pods", namespace: "checkout", name: POD.name })).toMatchObject({
      ok: false,
      code: "failed",
    });
    expect(screen.queryByTestId("rollout-panel")).toBeNull();

    // Open the panel, then switch the window to another cluster: it must close.
    expect(dispatch("resource.rolloutUndo", DEPLOY)).toMatchObject({ ok: true });
    await screen.findByTestId("rollout-panel");
    expect(dispatch("view.showResource", { gvr: "apps/v1/deployments" }).ok).toBe(true);
    await within(zone("main")).findByText("checkout-api");
    await connectTo("kind-k8x-test");
    await waitFor(() => expect(screen.queryByTestId("rollout-panel")).toBeNull());

    // The deployments tab is now stale (pinned prod-eu-west): handlers refuse it too.
    const tab = tabsIn("main").find((t) => (t.textContent ?? "").includes("Resources · apps/v1/deployments"));
    expect(tab).toBeTruthy();
    fireEvent.click(tab as HTMLElement);
    await screen.findByTestId("stale-tab");
    expect(dispatch("resource.rolloutUndo", DEPLOY)).toMatchObject({ ok: false, code: "unavailable" });
    expect(dispatch("resource.cordon", { name: NODE })).toMatchObject({ ok: false, code: "unavailable" });
    expect(dispatch("resource.uncordon", { name: NODE })).toMatchObject({ ok: false, code: "unavailable" });
    expect(screen.queryByTestId("rollout-panel")).toBeNull();
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.executes).toEqual([]);
  });
});
