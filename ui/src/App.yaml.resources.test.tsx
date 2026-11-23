/**
 * CS-13 slice 13-7 regression pins — `y` on a generic resource-table row opens
 * the manifest editor tab for THAT object, namespaced and cluster-scoped
 * (openspec/changes/cs-13-monaco-schema/tasks.md 13-7, design Q4).
 * Planner-owned — READ-ONLY for implementers.
 *
 * GREEN AT PLANNER PASS: CS-21-2a already wires `y` -> `resource.editYaml`
 * (with `gvr`) -> `openObjectYaml` for generic tables, so these two tests pass
 * on HEAD and guard against regressions while 13-6 swaps the editor. No red
 * test exists for 13-7 (see tasks.md Open questions). `watchPods` is a
 * controllable fake; `viewManifest` records the target it is asked to load,
 * which is the observable contract (tab titles are not pinned).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { ManifestView, ResourceRef } from "./lib/manifest/manifest";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  loads: [] as Array<{ clusterId: string; target: ResourceRef }>,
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

vi.mock("./lib/manifest/manifest", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/manifest/manifest")>();
  return {
    ...actual,
    viewManifest: async (clusterId: string, target: ResourceRef): Promise<ManifestView> => {
      fake.loads.push({ clusterId, target });
      const doc = { apiVersion: "v1", kind: "Object", metadata: { name: target.name } };
      return { text: JSON.stringify(doc, null, 2), format: "json", masked: false, editable: true, kind: "Object", apiVersion: "v1" };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
    ),
    { op: "resyncDone" },
  ];
  sub.seq += 1;
  const status: WatchStatus = { state: "live" };
  act(() => sub.onBatch({ clusterId: sub.args.clusterId, subscriptionId: sub.id, gvr: "v1/pods", seq: sub.seq, deltas, status }));
}

const POD = MOCK_PODS[1];
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const paletteInput = () => screen.getByTestId("palette-input") as HTMLInputElement;

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD]);
  await screen.findByText(POD.name);
}

async function jump(text: string, label: string) {
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  fireEvent.change(paletteInput(), { target: { value: text } });
  expect(await screen.findByText(label)).toBeTruthy();
  fireEvent.keyDown(paletteInput(), { key: "Enter" });
}

/** Select the first data row of the open resources tab and press `y` on the grid. */
async function pressYOnFirstRow() {
  const view = await within(zone("main")).findByTestId("resource-view");
  const row = (await within(view).findAllByTestId("resource-row"))[0];
  fireEvent.click(row);
  fireEvent.keyDown(within(view).getByTestId("resource-scroll"), { key: "y" });
}

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.loads.length = 0;
});

describe("App — y on a generic resource row opens the manifest editor (CS-13-7)", () => {
  it("a namespaced built-in kind (Deployment) loads apps/v1 deployments for that row", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await jump(":deploy", "Deployment");
    await pressYOnFirstRow();
    await waitFor(() => expect(fake.loads).toHaveLength(1));
    expect(fake.loads[0].clusterId).toBe("prod-eu-west");
    expect(fake.loads[0].target).toMatchObject({ group: "apps", version: "v1", resource: "deployments" });
    expect(fake.loads[0].target.name).not.toBe("");
    expect(fake.loads[0].target.namespace).toBe("checkout");
    expect(await within(zone("main")).findByTestId("manifest-text")).toBeTruthy();
  });

  it("a cluster-scoped kind (Node) opens with a null namespace", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.keyDown(window, { key: "p", ctrlKey: true });
    fireEvent.change(paletteInput(), { target: { value: "no" } });
    expect(await screen.findByText("Node")).toBeTruthy();
    fireEvent.keyDown(paletteInput(), { key: "Enter" });
    await pressYOnFirstRow();
    await waitFor(() => expect(fake.loads).toHaveLength(1));
    expect(fake.loads[0].target).toMatchObject({ group: "", version: "v1", resource: "nodes", namespace: null });
    expect(await within(zone("main")).findByTestId("manifest-text")).toBeTruthy();
  });
});
