/**
 * CS-28-3w IMPLEMENTER tests — App wiring for cluster-scoped delete
 * (openspec/changes/cs-28-cluster-scoped-delete/tasks.md 28-3 "Wiring pass",
 * design.md §4 / ui-ux.md §1–4/§6, feature.md §1–6):
 *   (a) a cluster-scoped row (v1/namespaces) offers Delete… ONLY in the
 *       ResourceTable toolbar AND the ObjectInspector header; the RBAC
 *       preflight targets carry `namespace: null`;
 *   (b) the inspector Delete… opens the ONE MutationDialog (cluster copy +
 *       impact warning), prepare runs with the null-namespace target, the
 *       typed word `delete` gates Confirm, execute runs once, a Namespace
 *       reports `Terminating`;
 *   (c) the toolbar Delete… opens the same one dialog; the registry
 *       command path stays CLOSED for cluster-scoped objects (Q4:
 *       `resource.delete` keeps its frozen required `namespace` arg), and
 *       scale/restart are refused for them;
 *   (d) a protected namespace (kube-system) shows a disabled Delete… with
 *       the static protected reason and NEVER checks access;
 *   (e) Q3: deleting the window's pinned Namespace shows the one-line
 *       notice AND resets the pin to All namespaces (the next namespaced
 *       tab opens in `*`);
 *   (f) Q3 negative: deleting a NON-pinned Namespace keeps the pin;
 *   (g) a denied cluster delete is disabled with the static reason naming
 *       verb + resource only (no namespace part).
 *
 * Harness = AppWiring.test.tsx (controllable `watchPods` fake + registry
 * capture + mutation adapter fakes); the mock-mode `listResourceTable`
 * serves the demo `v1/namespaces` page (checkout / payments / default /
 * kube-system, all `namespace: null`). Planner-owned acceptance tests stay
 * untouched.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { ListTableArgs, PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { CommandRegistry, DispatchResult } from "./lib/commands/registry";
import type { WhenContext } from "./lib/commands/when";
import type { ExecuteArgs, MutationAccess, MutationPlan, PrepareArgs, ResourceRef } from "./lib/mutation/mutation";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  registry: null as unknown,
  tableCalls: [] as unknown[],
  access: [] as unknown[],
  prepares: [] as unknown[],
  executes: [] as unknown[],
  deny: false,
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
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
    listResourceTable: async (args: ListTableArgs) => {
      fake.tableCalls.push(args);
      // Mock mode serves the demo v1/namespaces page (cluster-scoped rows).
      return actual.listResourceTable(args);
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
  const KIND_BY_RESOURCE: Record<string, string> = { namespaces: "Namespace", nodes: "Node" };
  return {
    ...actual,
    mutationAccess: async (clusterId: string, target: ResourceRef): Promise<MutationAccess> => {
      fake.access.push({ clusterId, target });
      return {
        delete: fake.deny ? "denied" : "allowed",
        scale: "notApplicable",
        restart: "notApplicable",
      };
    },
    prepareMutation: async (args: PrepareArgs): Promise<MutationPlan> => {
      fake.prepares.push(args);
      return {
        confirmId: `c-${fake.prepares.length}`,
        action: args.action,
        kind: KIND_BY_RESOURCE[args.target.resource] ?? "Object",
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
      const index = Number(args.confirmId.slice(2)) - 1;
      const prepared = fake.prepares[index] as PrepareArgs | undefined;
      return {
        action: { type: "delete" as const },
        namespace: "",
        name: prepared?.target.name ?? "unknown",
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const tableCalls = () => fake.tableCalls as ListTableArgs[];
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

/** Open the cluster-scoped v1/namespaces table (demo fixture rows). */
async function openNamespacesTable() {
  expect(dispatch("view.showResource", { gvr: "v1/namespaces" }).ok).toBe(true);
  const view = await within(zone("main")).findByTestId("resource-view");
  await within(view).findByText("checkout");
  return view;
}

/** Click a row: selects it (toolbar actions) AND opens the generic inspector. */
async function selectRow(view: HTMLElement, name: string) {
  const rowText = await within(view).findByText(name);
  const row = rowText.closest("tr");
  if (row === null) throw new Error(`no row for ${name}`);
  fireEvent.click(row);
  await within(zone("right")).findByTestId("object-inspector");
}

/** CS-46 integrity-ack: the inspector's Delete… lives only in the frame's ⋯ menu; open it first. */
async function openInspectorMenu() {
  fireEvent.click(await within(zone("right")).findByTestId("object-inspector-menu"));
}

const NS_TARGET = { group: "", version: "v1", resource: "namespaces", namespace: null, name: "checkout" };

/** Run the typed-delete confirm flow; returns after execute resolved. */
async function confirmDelete(dialog: HTMLElement) {
  const ok = within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;
  // Wait for the dry-run plan (the label leaves "Preparing…"), then type the
  // phrase — Confirm only enables once the typed text matches exactly.
  await waitFor(() => expect(ok.textContent).not.toBe("Preparing…"));
  fireEvent.change(within(dialog).getByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
  await waitFor(() => expect(ok.disabled).toBe(false));
  fireEvent.click(ok);
  await waitFor(() => expect(fake.executes.length).toBeGreaterThan(0));
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.registry = null;
  fake.tableCalls.length = 0;
  fake.access.length = 0;
  fake.prepares.length = 0;
  fake.executes.length = 0;
  fake.deny = false;
});

describe("App — cluster-scoped delete wiring (CS-28-3w implementer)", () => {
  it("(a) a namespaces row offers Delete… only, in the toolbar AND the inspector; access targets namespace null", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openNamespacesTable();
    await selectRow(view, "checkout");

    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    expect(del.textContent).toBe("Delete…");
    expect(within(view).queryByTestId("resource-action-scale")).toBeNull();
    expect(within(view).queryByTestId("resource-action-restart")).toBeNull();

    await openInspectorMenu();
    const inspectorDel = (await within(zone("right")).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(inspectorDel.disabled).toBe(false));
    expect(within(zone("right")).queryByTestId("resource-action-scale")).toBeNull();
    expect(within(zone("right")).queryByTestId("resource-action-restart")).toBeNull();

    // The RBAC preflight ran for the WINDOW's cluster with a null-namespace
    // target — once per surface instance (1..2, order-agnostic, as AppWiring).
    const keyOf = (a: unknown) => JSON.stringify(a);
    const uniq = [...new Set(fake.access.map(keyOf))];
    expect(uniq.map((k) => JSON.parse(k))).toEqual([{ clusterId: "prod-eu-west", target: NS_TARGET }]);
    for (const k of uniq) {
      const n = fake.access.filter((a) => keyOf(a) === k).length;
      expect(n).toBeGreaterThanOrEqual(1);
      expect(n).toBeLessThanOrEqual(2);
    }
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
  });

  it("(b) inspector Delete… opens the one cluster dialog; typed delete; execute once; Terminating", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openNamespacesTable();
    await selectRow(view, "checkout");
    await openInspectorMenu();
    const del = (await within(zone("right")).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    fireEvent.click(del);

    const dialog = await screen.findByTestId("mutation-dialog");
    expect(screen.getAllByTestId("mutation-dialog")).toHaveLength(1);
    // Cluster copy (ui-ux §2): Cluster/Kind/Name rows, no namespace row.
    const summary = await within(dialog).findByTestId("mutation-summary");
    expect(summary.textContent).toContain("Cluster-scoped object (not in any namespace)");
    expect(summary.textContent).toContain("prod-eu-west");
    expect(summary.textContent).toContain("Namespace");
    expect(summary.textContent).toContain("checkout");
    expect(summary.textContent).not.toContain("in namespace");
    // Variant B impact warning for a Namespace (ui-ux §3).
    const impact = within(dialog).getByTestId("mutation-cluster-impact");
    expect(impact.textContent).toContain("Deletes the namespace and everything inside it");

    await waitFor(() =>
      expect(fake.prepares).toEqual([
        { clusterId: "prod-eu-west", target: NS_TARGET, action: { type: "delete" } },
      ]),
    );
    const ok = within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
    expect(ok.textContent).toBe("Delete Namespace");
    fireEvent.click(ok);
    expect(fake.executes).toEqual([]);
    fireEvent.change(within(dialog).getByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    fireEvent.click(ok);
    await waitFor(() => expect(fake.executes).toEqual([{ clusterId: "prod-eu-west", confirmId: "c-1" }]));
    expect(within(dialog).getByTestId("mutation-status").textContent).toBe("Terminating");
  });

  it("(c) toolbar Delete… opens the same one dialog; the registry command path stays closed (Q4); scale/restart refused", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openNamespacesTable();
    await selectRow(view, "checkout");
    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    fireEvent.click(del);

    const dialog = await screen.findByTestId("mutation-dialog");
    expect(screen.getAllByTestId("mutation-dialog")).toHaveLength(1);
    await waitFor(() =>
      expect(fake.prepares).toEqual([
        { clusterId: "prod-eu-west", target: NS_TARGET, action: { type: "delete" } },
      ]),
    );
    fireEvent.click(within(dialog).getByTestId("mutation-cancel"));
    await waitFor(() => expect(screen.queryByTestId("mutation-dialog")).toBeNull());

    // Q4: the command/palette path stays closed for cluster-scoped objects —
    // `resource.delete` keeps its frozen required `namespace` arg (a DNS
    // label), so a namespace-less dispatch is invalidArgs and opens nothing.
    expect(dispatch("resource.delete", { gvr: "v1/namespaces", name: "checkout" })).toMatchObject({
      ok: false,
      code: "invalidArgs",
    });
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    // Scale / Restart are never offered for a cluster-scoped kind (D8).
    for (const id of ["resource.scale", "resource.restart"]) {
      expect(dispatch(id, { gvr: "v1/namespaces", namespace: "checkout", name: "checkout" })).toMatchObject({
        ok: false,
        code: "failed",
      });
    }
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.prepares).toHaveLength(1);
    expect(fake.executes).toEqual([]);
  });

  it("(d) a protected namespace: disabled Delete… + static reason, no access check, no dialog", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openNamespacesTable();
    await selectRow(view, "kube-system");

    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    expect(del.disabled).toBe(true);
    expect(within(view).getByTestId("resource-actions-protected").textContent).toBe(
      "Protected: k8x does not delete system namespaces or system RBAC objects.",
    );
    await openInspectorMenu();
    expect(within(zone("right")).getByTestId("resource-actions-protected").textContent).toBe(
      "Protected: k8x does not delete system namespaces or system RBAC objects.",
    );
    // No access check for the protected object (design §4.2) — and none for
    // any other target either (only kube-system is selected).
    expect(fake.access).toEqual([]);
    fireEvent.click(del);
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
  });

  it("(e) Q3: deleting the pinned Namespace shows the notice and resets the pin to All namespaces", async () => {
    render(<App />);
    await connectTo("prod-eu-west"); // default namespace checkout ⇒ the window pin
    await waitFor(() => expect(screen.getByTestId("breadcrumb-namespace").textContent).toBe("checkout"));
    const view = await openNamespacesTable();
    await selectRow(view, "checkout");
    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    fireEvent.click(del);
    const dialog = await screen.findByTestId("mutation-dialog");
    await confirmDelete(dialog);

    // The dialog got the window's pin (pinnedNamespace) and shows the Q3 notice.
    const notice = await within(dialog).findByTestId("mutation-ns-deleted-notice");
    expect(notice.textContent).toContain("Namespace checkout was deleted. Showing all namespaces.");
    // App reset the pin to All namespaces (the switch focuses the `*` Pods tab).
    await waitFor(() => expect(screen.getByTestId("breadcrumb-namespace").textContent).toBe("all namespaces"));

    fireEvent.click(within(dialog).getByTestId("mutation-close"));
    await waitFor(() => expect(screen.queryByTestId("mutation-dialog")).toBeNull());
    // The NEXT namespaced tab opens in all namespaces, not the deleted pin.
    expect(dispatch("view.showResource", { gvr: "apps/v1/statefulsets" }).ok).toBe(true);
    await waitFor(() =>
      expect(tableCalls().some((a) => a.resource === "statefulsets" && a.allNamespaces && a.namespace === null)).toBe(true),
    );
    expect(screen.getByTestId("breadcrumb-namespace").textContent).toBe("all namespaces");
  });

  it("(f) Q3 negative: deleting a NON-pinned Namespace keeps the pin and shows no notice", async () => {
    render(<App />);
    await connectTo("prod-eu-west"); // pin = checkout
    const view = await openNamespacesTable();
    await selectRow(view, "payments");
    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    fireEvent.click(del);
    const dialog = await screen.findByTestId("mutation-dialog");
    await confirmDelete(dialog);

    await within(dialog).findByTestId("mutation-status");
    expect(within(dialog).queryByTestId("mutation-ns-deleted-notice")).toBeNull();
    fireEvent.click(within(dialog).getByTestId("mutation-close"));
    await waitFor(() => expect(screen.queryByTestId("mutation-dialog")).toBeNull());
    // The pin is untouched: the next namespaced tab still opens in checkout.
    expect(dispatch("view.showResource", { gvr: "apps/v1/statefulsets" }).ok).toBe(true);
    await waitFor(() =>
      expect(
        tableCalls().some((a) => a.resource === "statefulsets" && !a.allNamespaces && a.namespace === "checkout"),
      ).toBe(true),
    );
    expect(screen.getByTestId("breadcrumb-namespace").textContent).toBe("checkout");
  });

  it("(g) a denied cluster delete is disabled with the reason naming verb + resource only", async () => {
    fake.deny = true;
    render(<App />);
    await connectTo("prod-eu-west");
    const view = await openNamespacesTable();
    await selectRow(view, "checkout");
    const del = (await within(view).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() =>
      expect(within(view).getByTestId("resource-action-delete-reason").textContent).toBe(
        "Not allowed: RBAC denies delete namespaces",
      ),
    );
    expect(del.disabled).toBe(true);
    fireEvent.click(del);
    expect(screen.queryByTestId("mutation-dialog")).toBeNull();
    expect(fake.prepares).toEqual([]);
    expect(fake.executes).toEqual([]);
  });
});
