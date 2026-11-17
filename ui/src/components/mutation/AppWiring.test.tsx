/**
 * CS-12-2 IMPLEMENTER tests — App wiring for mutations (tasks.md Definition
 * of Done, 12-2 a/b/c; openspec/changes/cs-12-mutations/design.md §4.5):
 *   (a) a SELECTED `apps/v1/deployments` row in the resources table offers
 *       Delete… / Scale… / Restart…; a daemonset row offers no Scale…;
 *   (b) Scale… from that toolbar opens the MutationDialog with the row's
 *       target and the WINDOW's clusterId/context (prepare only after Review);
 *   (c) the `resource.delete|scale|restart` handlers return `unavailable` and
 *       open nothing when no cluster is connected or the focused tab is stale
 *       (pinned to another cluster).
 *
 * Harness = App.resources.test.tsx (controllable `watchPods` fake +
 * `listResourceTable` serving a daemonsets page with no fixture) +
 * App.columns.test.tsx (registry capture) + App.mutation.test.tsx (mutation
 * adapter fakes). Planner-owned acceptance tests stay untouched.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../../App";
import { setSettings as seedSettings } from "../../lib/settings/settings";
import type { ListTableArgs, PodDelta, ResourceTablePage, WatchBatch, WatchPodsArgs, WatchStatus } from "../../lib/api";
import type { PodRow_Serialize as PodRow } from "../../lib/bindings";
import type { CommandRegistry, DispatchResult } from "../../lib/commands/registry";
import type { WhenContext } from "../../lib/commands/when";
import type { ExecuteArgs, MutationAccess, MutationPlan, PrepareArgs, ResourceRef } from "../../lib/mutation/mutation";
import { MOCK_PODS } from "../../lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  registry: null as unknown,
  access: [] as unknown[],
  prepares: [] as unknown[],
  executes: [] as unknown[],
  failConnect: false,
}));

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    connect: async (...args: Parameters<typeof actual.connect>) => {
      if (fake.failConnect) throw { kind: "auth", message: "boom" };
      return actual.connect(...args);
    },
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, unwatched: false, seq: 0 };
      fake.subs.push(sub);
      return {
        subscriptionId: sub.id,
        unwatch: async () => {
          sub.unwatched = true;
        },
      };
    },
    listResourceTable: async (args: ListTableArgs): Promise<ResourceTablePage> => {
      // No daemonsets fixture exists — serve one namespaced row so the
      // restart-only action set can be exercised (design §4.1 matrix).
      if (args.resource === "daemonsets") {
        return {
          clusterId: args.clusterId,
          gvr: "apps/v1/daemonsets",
          namespaced: true,
          namespace: args.allNamespaces ? null : (args.namespace ?? "default"),
          columns: [
            { name: "Name", type: "string", format: "name", priority: 0, description: "name" },
            { name: "Ready", type: "string", format: "", priority: 0, description: "ready" },
          ],
          rows: [
            { uid: "ds-1", name: "node-agent", namespace: "checkout", resourceVersion: "1", createdAt: null, cells: ["node-agent", "1/1"] },
          ],
          continueToken: null,
          resourceVersion: "1",
          remainingItemCount: null,
          truncatedRows: false,
          truncatedColumns: false,
        };
      }
      return actual.listResourceTable(args);
    },
  };
});

vi.mock("../../lib/commands/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/commands/registry")>();
  return {
    ...actual,
    createCommandRegistry: (...args: Parameters<typeof actual.createCommandRegistry>) => {
      const registry = actual.createCommandRegistry(...args);
      fake.registry = registry;
      return registry;
    },
  };
});

vi.mock("../../lib/mutation/mutation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/mutation/mutation")>();
  return {
    ...actual,
    mutationAccess: async (clusterId: string, target: ResourceRef): Promise<MutationAccess> => {
      fake.access.push({ clusterId, target });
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
        kind: "Deployment",
        namespace: args.target.namespace ?? "",
        name: args.target.name,
        controller: null,
        currentReplicas: 3,
        terminating: false,
        expiresInSecs: 120,
      };
    },
    executeMutation: async (args: ExecuteArgs) => {
      fake.executes.push(args);
      return { action: { type: "scale" as const, replicas: 2 }, namespace: "checkout", name: "checkout-api" };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const POD = MOCK_PODS[1];

function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null = null) {
  sub.seq += 1;
  const batch: WatchBatch = {
    clusterId: sub.args.clusterId,
    subscriptionId: sub.id,
    gvr: "v1/pods",
    seq: sub.seq,
    deltas,
    status,
  };
  act(() => sub.onBatch(batch));
}

function sync(sub: Sub, rows: PodRow[]) {
  emit(
    sub,
    [
      { op: "resyncStart" },
      ...rows.map((r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r })),
      { op: "resyncDone" },
    ],
    { state: "live" },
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

/** Open a resources tab and select its first row (checkout-api / node-agent). */
async function openAndSelectFirstRow(gvr: string, rowName: string) {
  expect(dispatch("view.showResource", { gvr }).ok).toBe(true);
  const view = await within(zone("main")).findByTestId("resource-view");
  const rowText = await within(view).findByText(rowName);
  const row = rowText.closest("tr");
  if (row === null) throw new Error(`no row for ${rowName}`);
  fireEvent.click(row);
  return view;
}

const TARGET_ARGS = { gvr: "apps/v1/deployments", namespace: "checkout", name: "checkout-api" };
const MUTATION_IDS = ["resource.delete", "resource.scale", "resource.restart"] as const;

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.registry = null;
  fake.access.length = 0;
  fake.prepares.length = 0;
  fake.executes.length = 0;
  fake.failConnect = false;
});

describe("App — mutation wiring (CS-12-2 implementer, DoD a/b/c)", () => {
  it("(a) a selected deployments row offers Delete…/Scale…/Restart…; a daemonset row offers no Scale…", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(dispatch("view.showResource", { gvr: "apps/v1/deployments" }).ok).toBe(true);
    const view = await within(zone("main")).findByTestId("resource-view");
    await within(view).findByText("checkout-api");
    // No row selected ⇒ no actions slot at all (selected-row only, ui-ux §2.2).
    expect(within(view).queryByTestId("resource-actions")).toBeNull();
    fireEvent.click(within(view).getAllByTestId("resource-row")[0]);
    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    expect(within(view).getByTestId("resource-action-delete").textContent).toBe("Delete…");
    expect(within(view).getByTestId("resource-action-scale").textContent).toBe("Scale…");
    expect(within(view).getByTestId("resource-action-restart").textContent).toBe("Restart…");

    // A daemonset row: delete + restart only (backend `supports` matrix).
    const dsView = await openAndSelectFirstRow("apps/v1/daemonsets", "node-agent");
    const dsDel = (await within(dsView).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(dsDel.disabled).toBe(false));
    expect(within(dsView).queryByTestId("resource-action-scale")).toBeNull();
    expect(within(dsView).getByTestId("resource-action-restart").textContent).toBe("Restart…");

    // The RBAC preflight ran for the WINDOW's cluster with each row's target.
    // evolved by cs-21 (planner edit): a row click now also opens the generic
    // inspector, whose toolbar (ResourceActions, by design) re-checks the SAME
    // target once per instance — each target appears 1..2 times, order-agnostic.
    const keyOf = (a: unknown) => JSON.stringify(a);
    const uniq = [...new Set(fake.access.map(keyOf))];
    expect(uniq.map((k) => JSON.parse(k))).toEqual([
      {
        clusterId: "prod-eu-west",
        target: { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "checkout-api" },
      },
      {
        clusterId: "prod-eu-west",
        target: { group: "apps", version: "v1", resource: "daemonsets", namespace: "checkout", name: "node-agent" },
      },
    ]);
    for (const k of uniq) {
      const n = fake.access.filter((a) => keyOf(a) === k).length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(2);
    }
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
  });

  it("(b) Scale… from the row toolbar opens the dialog with the row target and the window's cluster/context", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openAndSelectFirstRow("apps/v1/deployments", "checkout-api");
    const scale = (await within(view).findByTestId("resource-action-scale")) as HTMLButtonElement;
    await waitFor(() => expect(scale.disabled).toBe(false));
    fireEvent.click(scale);

    const dialog = await screen.findByTestId("mutation-dialog");
    expect(within(dialog).getByText("Scale Workload")).toBeTruthy();
    // Step 1 is text-only: no plan (and no prepare) before Review.
    expect(within(dialog).queryByTestId("mutation-summary")).toBeNull();
    expect(fake.prepares).toEqual([]);
    fireEvent.change(within(dialog).getByTestId("mutation-replicas"), { target: { value: "2" } });
    fireEvent.click(within(dialog).getByTestId("mutation-review"));

    await waitFor(() =>
      expect(fake.prepares).toEqual([
        {
          clusterId: "prod-eu-west",
          target: { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "checkout-api" },
          action: { type: "scale", replicas: 2 },
        },
      ]),
    );
    const summary = await within(dialog).findByTestId("mutation-summary");
    expect(summary.textContent).toBe(
      "Scale Deployment checkout-api in namespace checkout on context prod-eu-west from 3 to 2 replicas",
    );
    // Scale is Confirm-only (DECISIONS #40): no typed phrase, nothing executed.
    expect(within(dialog).queryByTestId("mutation-confirm-phrase")).toBeNull();
    const ok = within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;
    expect(ok.disabled).toBe(false);
    expect(ok.textContent).toBe("Scale");
    expect(fake.executes).toEqual([]);
  });

  it("(c) the handlers return unavailable and open nothing with no cluster or a stale tab", async () => {
    render(<App />);
    // No cluster connected: the handler's own guard refuses even when the
    // dispatch context claims `clusterConnected` (defence in depth).
    for (const id of MUTATION_IDS) {
      expect(dispatch(id, TARGET_ARGS)).toMatchObject({ ok: false, code: "unavailable" });
    }
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);

    // Connect, open a deployments tab, then switch the window to another
    // cluster: the tab is stale and the handlers must refuse it too.
    await connectTo("prod-eu-west");
    expect(dispatch("view.showResource", { gvr: "apps/v1/deployments" }).ok).toBe(true);
    await within(zone("main")).findByText("checkout-api");
    await connectTo("kind-k8x-test");
    const resourcesTab = tabsIn("main").find((t) => (t.textContent ?? "").includes("Resources · apps/v1/deployments"));
    expect(resourcesTab).toBeTruthy();
    fireEvent.click(resourcesTab as HTMLElement);
    const stale = await screen.findByTestId("stale-tab");
    expect(stale.textContent).toContain("stale — pinned prod-eu-west ≠ window kind-k8x-test");

    for (const id of MUTATION_IDS) {
      expect(dispatch(id, TARGET_ARGS)).toMatchObject({ ok: false, code: "unavailable" });
    }
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
  });

  it("(d) the dialog closes when the window switches to another cluster (no execute possible)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openAndSelectFirstRow("apps/v1/deployments", "checkout-api");
    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    fireEvent.click(del);
    await screen.findByTestId("mutation-dialog");

    await connectTo("kind-k8x-test");
    await waitFor(() => expect(screen.queryByTestId("mutation-dialog")).toBeNull());
    expect(fake.executes).toEqual([]);
  });

  it("(e) the dialog closes when the window disconnects", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openAndSelectFirstRow("apps/v1/deployments", "checkout-api");
    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    fireEvent.click(del);
    await screen.findByTestId("mutation-dialog");

    fake.failConnect = true;
    fireEvent.change(screen.getByTestId("context-picker"), { target: { value: "kind-k8x-test" } });
    await waitFor(() => expect(screen.queryByTestId("mutation-dialog")).toBeNull());
    expect(fake.executes).toEqual([]);
  });
});
