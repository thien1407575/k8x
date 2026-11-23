/**
 * CS-16b acceptance — go-to object, pasted paths, recent + pinned and the
 * titlebar breadcrumb wired in App
 * (openspec/changes/cs-16b-resource-goto/design.md §App wiring;
 * ui-shell §5.1 UXR-26/27, UXR-10/21, DECISIONS #34).
 *
 * `watchPods` is a controllable fake (as in App.palette.test.tsx);
 * `listResourceTable` wraps the mock-mode adapter, records calls and serves
 * `v1/namespaces` and a Secret page whose cells must never surface.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { ListTableArgs, PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";
import { GOTO_PAGE_LIMIT } from "./lib/commands/goto";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  tableCalls: [] as unknown[],
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  const page = (args: ListTableArgs, gvr: string, rows: unknown[], columns: unknown[] = []) => ({
    clusterId: args.clusterId,
    gvr,
    namespaced: gvr !== "v1/namespaces",
    namespace: gvr === "v1/namespaces" || args.allNamespaces ? null : args.namespace,
    columns,
    rows,
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  });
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
      if (args.resource === "namespaces") {
        const row = (name: string) => ({ uid: `ns-${name}`, name, namespace: null, resourceVersion: "1", createdAt: null, cells: [name] });
        return page(args, "v1/namespaces", ["checkout", "default", "kube-system"].map(row));
      }
      if (args.resource === "secrets") {
        return page(
          args,
          "v1/secrets",
          [{ uid: "s-1", name: "db-creds", namespace: "checkout", resourceVersion: "1", createdAt: null, cells: ["db-creds", "s3cr3t-STATUS", "c2VjcmV0"] }],
          [
            { name: "Name", type: "string", format: "name", priority: 0, description: "" },
            { name: "Status", type: "string", format: "", priority: 0, description: "" },
            { name: "Data", type: "string", format: "", priority: 0, description: "" },
          ],
        );
      }
      return actual.listResourceTable(args);
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const tableCalls = () => fake.tableCalls as ListTableArgs[];

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
}
function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null = null) {
  sub.seq += 1;
  act(() =>
    sub.onBatch({ clusterId: sub.args.clusterId, subscriptionId: sub.id, gvr: "v1/pods", seq: sub.seq, deltas, status }),
  );
}
function sync(sub: Sub, rows: PodRow[]) {
  emit(sub, [{ op: "resyncStart" }, ...rows.map(upsert), { op: "resyncDone" }], { state: "live" });
}

const POD = MOCK_PODS[1];
const PAY = MOCK_PODS[4]; // payments-6c7d8f9b-xk2l4 · checkout · ContainerCreating

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD, PAY]);
  await within(zone("main")).findByText(POD.name);
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const tabsIn = (z: "main" | "bottom" | "right") => within(zone(z)).queryAllByRole("tab");
const selectedTitle = (z: "main" | "bottom" | "right") =>
  tabsIn(z).find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? "";
const palette = () => screen.queryByTestId("command-palette");
const paletteInput = () => screen.getByTestId("palette-input") as HTMLInputElement;
const typeIn = (text: string) => fireEvent.change(paletteInput(), { target: { value: text } });
const enter = (mods: Record<string, boolean> = {}) => fireEvent.keyDown(paletteInput(), { key: "Enter", ...mods });
const quickOpen = () => fireEvent.keyDown(window, { key: "p", ctrlKey: true });
const item = (key: string) => screen.getAllByTestId("palette-item").find((i) => i.getAttribute("data-key") === key);
const itemKeys = () => screen.queryAllByTestId("palette-item").map((i) => i.getAttribute("data-key") ?? "");
const objKey = (gvr: string, ns: string | null, name: string) => `obj:${JSON.stringify([gvr, ns, name])}`;
const crumbs = () => within(screen.getByTestId("breadcrumb")).getAllByRole("button").map((b) => b.textContent);

/** Arrow to the item with `key`, then Enter. */
function runItem(key: string) {
  for (let i = 0; i < 60; i += 1) {
    const active = screen.getAllByTestId("palette-item").find((x) => x.getAttribute("aria-selected") === "true");
    if (active?.getAttribute("data-key") === key) break;
    fireEvent.keyDown(paletteInput(), { key: "ArrowDown" });
  }
  enter();
}

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.tableCalls.length = 0;
});

describe("App — go-to object (Ctrl+P, UXR-26/27)", () => {
  it("a name finds objects across kinds: pods from the watch cache, other kinds from ONE Table page each", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fake.tableCalls.length = 0;
    quickOpen();
    typeIn("payments");
    await waitFor(() => expect(item(objKey("apps/v1/deployments", "checkout", "payments"))).toBeTruthy());
    expect(item(objKey("apps/v1/deployments", "checkout", "payments"))?.textContent).toContain("Deployment · checkout · 1/2");
    expect(item(objKey("v1/pods", "checkout", PAY.name))?.textContent).toContain("Pod · checkout · ContainerCreating");
    const calls = tableCalls();
    expect(calls.some((a) => a.resource === "pods")).toBe(false); // pods come from the live cache
    expect(calls.some((a) => a.resource === "secrets")).toBe(false); // never searched by default
    expect(calls.find((a) => a.resource === "deployments")).toEqual({
      clusterId: "prod-eu-west",
      group: "apps",
      version: "v1",
      resource: "deployments",
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: null,
      fieldSelector: null,
      limit: GOTO_PAGE_LIMIT,
      continueToken: null,
    });
    for (const a of calls) {
      expect(a.limit).toBe(GOTO_PAGE_LIMIT);
      expect(a.continueToken).toBeNull();
    }
    expect(new Set(calls.map((a) => a.resource)).size).toBe(calls.length);
  });

  it("Enter on a non-pod hit opens its table with the row selected and focused", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    quickOpen();
    typeIn("payments");
    await waitFor(() => expect(item(objKey("apps/v1/deployments", "checkout", "payments"))).toBeTruthy());
    runItem(objKey("apps/v1/deployments", "checkout", "payments"));
    expect(palette()).toBeNull();
    await waitFor(() => expect(selectedTitle("main")).toContain("Resources · apps/v1/deployments"));
    const grid = await within(zone("main")).findByTestId("resource-scroll");
    await waitFor(() => expect(grid.getAttribute("aria-activedescendant")).not.toBeNull());
    const selected = document.getElementById(grid.getAttribute("aria-activedescendant") ?? "");
    expect(selected?.textContent).toContain("payments");
    expect(document.activeElement).toBe(grid);
  });

  it("Enter on a pod hit opens its inspector", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    quickOpen();
    typeIn("payments-6c");
    await waitFor(() => expect(item(objKey("v1/pods", "checkout", PAY.name))).toBeTruthy());
    runItem(objKey("v1/pods", "checkout", PAY.name));
    await waitFor(() => expect(tabsIn("right").map((t) => t.textContent ?? "").join()).toContain(`Inspector · pod/${PAY.name}`));
  });

  it(":po <name> narrows to pods (CS-16a error superseded)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    typeIn(":po pay");
    await waitFor(() => expect(item(objKey("v1/pods", "checkout", PAY.name))).toBeTruthy());
    expect(screen.queryByText("object names after a kind are not supported yet")).toBeNull();
  });

  it("Secrets are searchable by name only — cell values never reach the UI", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    quickOpen();
    typeIn("secret db");
    await waitFor(() => expect(item(objKey("v1/secrets", "checkout", "db-creds"))).toBeTruthy());
    expect(item(objKey("v1/secrets", "checkout", "db-creds"))?.textContent).toContain("Secret · checkout");
    expect(document.body.textContent).not.toContain("s3cr3t");
    expect(document.body.textContent).not.toContain("c2VjcmV0");
  });

  it("-A searches all namespaces with the same one-page cap (UXR-10)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fake.tableCalls.length = 0;
    quickOpen();
    typeIn("deploy pay -A");
    await waitFor(() => expect(tableCalls().some((a) => a.resource === "deployments")).toBe(true));
    expect(tableCalls().find((a) => a.resource === "deployments")).toMatchObject({
      namespace: null,
      allNamespaces: true,
      limit: GOTO_PAGE_LIMIT,
      continueToken: null,
    });
  });
});

describe("App — pasted paths", () => {
  it("kind.group/name -n ns opens the table with the row selected, without a search list", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fake.tableCalls.length = 0;
    quickOpen();
    typeIn("deployment.apps/checkout-api -n checkout");
    await waitFor(() => expect(item("goto:apps/v1/deployments")).toBeTruthy());
    expect(tableCalls()).toEqual([]);
    enter();
    const grid = await within(zone("main")).findByTestId("resource-scroll");
    await waitFor(() => expect(grid.getAttribute("aria-activedescendant")).not.toBeNull());
    expect(document.getElementById(grid.getAttribute("aria-activedescendant") ?? "")?.textContent).toContain("checkout-api");
  });

  it("pod/name opens the inspector", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    quickOpen();
    typeIn(`pod/${POD.name} -n checkout`);
    await waitFor(() => expect(item("goto:v1/pods")).toBeTruthy());
    enter();
    await waitFor(() => expect(tabsIn("right").map((t) => t.textContent ?? "").join()).toContain(`Inspector · pod/${POD.name}`));
  });

  it("a path on another context only offers the user's context switch", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    quickOpen();
    typeIn("kind-k8x-test/default/pod/x");
    await waitFor(() => expect(item("ctx:kind-k8x-test")).toBeTruthy());
    expect(itemKeys()).toEqual(["ctx:kind-k8x-test"]);
    const before = subs().length;
    enter();
    await waitFor(() => expect(subs().length).toBe(before + 1));
    expect(last().args.clusterId).toBe("kind-k8x-test");
    // Ruling (Claude, spec owner, 2026-11-13): CS-18a removes an empty side
    // zone from the DOM, so "no inspector opened" = no `zone-right` or a
    // `zone-right` without tabs (was `tabsIn("right")`, which throws when the
    // zone is absent).
    const right = screen.queryByTestId("zone-right");
    expect(right ? within(right).queryAllByRole("tab") : []).toHaveLength(0);
  });
});

describe("App — recent + pinned (in-session, per cluster)", () => {
  it("opened objects show first on an empty palette; Ctrl+Enter pins; another cluster sees none", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    quickOpen();
    typeIn("payments");
    await waitFor(() => expect(item(objKey("apps/v1/deployments", "checkout", "payments"))).toBeTruthy());
    runItem(objKey("apps/v1/deployments", "checkout", "payments"));
    await waitFor(() => expect(palette()).toBeNull());

    quickOpen();
    expect(paletteInput().value).toBe("");
    const first = screen.getAllByTestId("palette-item")[0];
    expect(first.getAttribute("data-key")?.startsWith("recent:")).toBe(true);
    expect(first.textContent).toContain("payments");
    enter({ ctrlKey: true }); // pin, palette stays open
    expect(palette()).not.toBeNull();
    fireEvent.keyDown(paletteInput(), { key: "Escape" });

    quickOpen();
    const pinned = screen.getAllByTestId("palette-item")[0];
    expect(pinned.getAttribute("data-key")?.startsWith("pin:")).toBe(true);
    expect(pinned.textContent).toContain("pinned · deployments · checkout");
    fireEvent.keyDown(paletteInput(), { key: "Escape" });

    await connectTo("kind-k8x-test");
    quickOpen();
    expect(itemKeys().some((k) => k.startsWith("pin:") || k.startsWith("recent:"))).toBe(false);
  });
});

describe("App — titlebar breadcrumb", () => {
  it("shows namespace ▸ kind of the main tab (the cluster is the banner's, R-27-b)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(crumbs()).toEqual(["checkout", "pods"]);
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    typeIn(":deploy");
    await screen.findByText("Deployment");
    enter();
    await waitFor(() => expect(crumbs()).toEqual(["checkout", "deployments"]));
  });

  it("namespace level: picking a namespace reopens the SAME kind there", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
    typeIn(":deploy");
    await screen.findByText("Deployment");
    enter();
    await waitFor(() => expect(crumbs()[1]).toBe("deployments"));
    fireEvent.click(screen.getByTestId("breadcrumb-namespace"));
    expect(paletteInput().value).toBe(":ns ");
    await within(screen.getByTestId("command-palette")).findByText("kube-system");
    typeIn(":ns kube-system");
    enter();
    await waitFor(() => expect(selectedTitle("main")).toContain("Resources · apps/v1/deployments"));
    await waitFor(() =>
      expect(tableCalls().some((a) => a.resource === "deployments" && a.namespace === "kube-system" && a.limit === 500)).toBe(true),
    );
    expect(crumbs()).toEqual(["kube-system", "deployments"]);
  });

  it("kind level keeps the namespace; the cluster banner opens the context picker", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.click(screen.getByTestId("breadcrumb-kind"));
    expect(paletteInput().value).toBe("");
    typeIn("cm");
    await within(screen.getByTestId("command-palette")).findByText("ConfigMap");
    enter();
    await waitFor(() => expect(selectedTitle("main")).toContain("Resources · v1/configmaps"));
    await waitFor(() =>
      expect(tableCalls().some((a) => a.resource === "configmaps" && a.namespace === "checkout" && a.limit === 500)).toBe(true),
    );
    fireEvent.click(screen.getByRole("button", { name: "Change cluster: prod-eu-west" }));
    expect(paletteInput().value).toBe(":ctx ");
  });
});
