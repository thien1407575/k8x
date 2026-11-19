/**
 * CS-13a-2 acceptance — the `resources` activity body is the generic
 * ResourceTable (openspec/changes/cs-13a-2-generic-table/design.md §App
 * wiring; ui-shell §3/§5.3/§7/§9).
 *
 * `watchPods` is a controllable fake (as in App.palette.test.tsx);
 * `listResourceTable` wraps the mock-mode adapter, records calls and serves a
 * hostile ConfigMap table; everything else runs in mock mode.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { ListTableArgs, PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const EVIL = '<img src=x onerror="alert(1)">';

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  tableCalls: [] as unknown[],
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
      if (args.resource === "configmaps") {
        return {
          clusterId: args.clusterId,
          gvr: "v1/configmaps",
          namespaced: true,
          namespace: args.allNamespaces ? null : args.namespace,
          columns: [
            { name: "Name", type: "string", format: "name", priority: 0, description: "name" },
            { name: EVIL, type: "string", format: "", priority: 0, description: EVIL },
          ],
          rows: [
            { uid: "cm-1", name: EVIL, namespace: "checkout", resourceVersion: "1", createdAt: null, cells: [EVIL, EVIL] },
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

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD]);
  await screen.findByText(POD.name);
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const tabsIn = (z: "main" | "bottom" | "right") => within(zone(z)).queryAllByRole("tab");
const paletteInput = () => screen.getByTestId("palette-input") as HTMLInputElement;

async function jump(text: string, label: string) {
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  fireEvent.change(paletteInput(), { target: { value: text } });
  expect(await screen.findByText(label)).toBeTruthy();
  fireEvent.keyDown(paletteInput(), { key: "Enter" });
}

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.tableCalls.length = 0;
});

describe("App — resources activity (CS-13a-2)", () => {
  it(":deploy shows the generic table for the pinned namespace", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await jump(":deploy", "Deployment");
    const view = await within(zone("main")).findByTestId("resource-view");
    expect(await within(view).findByText("checkout-api")).toBeTruthy();
    expect(within(view).getByText("payments")).toBeTruthy();
    expect(within(view).getByTestId("resource-scope").textContent).toBe("namespace: checkout");
    expect(within(zone("main")).queryByText("Not available yet")).toBeNull();
    expect(tableCalls().filter((a) => a.resource === "deployments")[0]).toMatchObject({
      clusterId: "prod-eu-west",
      group: "apps",
      version: "v1",
      namespace: "checkout",
      allNamespaces: false,
      continueToken: null,
    });
    // A resources tab never opens a pods watch of its own.
    expect(subs()).toHaveLength(1);
  });

  it("Ctrl+P → a cluster-scoped kind opens with all namespaces and no Namespace column", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    fireEvent.change(paletteInput(), { target: { value: "no" } });
    expect(await screen.findByText("Node")).toBeTruthy();
    fireEvent.keyDown(paletteInput(), { key: "Enter" });
    const view = await within(zone("main")).findByTestId("resource-view");
    expect(await within(view).findByText("node-eu-1a-1")).toBeTruthy();
    expect(within(view).getByTestId("resource-scope").textContent).toBe("cluster-scoped");
    expect(within(view).queryByRole("columnheader", { name: "Namespace" })).toBeNull();
  });

  it("hostile cluster text renders as text only", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await jump(":cm", "ConfigMap");
    const view = await within(zone("main")).findByTestId("resource-view");
    await waitFor(() => expect(within(view).queryAllByTestId("resource-row")).toHaveLength(1));
    expect(view.querySelector("img")).toBeNull();
    expect(within(view).getAllByText(EVIL).length).toBeGreaterThan(0);
  });

  it("after a window context switch the resources tab is stale and never refetches", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await jump(":deploy", "Deployment");
    await within(zone("main")).findByText("checkout-api");
    const before = tableCalls().filter((a) => a.resource === "deployments").length;
    await connectTo("kind-k8x-test");
    const resourcesTab = tabsIn("main").find((t) => (t.textContent ?? "").includes("Resources · apps/v1/deployments"));
    expect(resourcesTab).toBeTruthy();
    fireEvent.click(resourcesTab as HTMLElement);
    const stale = await screen.findByTestId("stale-tab");
    expect(stale.textContent).toContain("stale — pinned prod-eu-west ≠ window kind-k8x-test");
    expect(screen.queryByTestId("resource-view")).toBeNull();
    expect(tableCalls().filter((a) => a.resource === "deployments")).toHaveLength(before);
  });
});
