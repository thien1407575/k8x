/**
 * CS-34-1b [red] — App owns the inspector panel width (default 400, in memory,
 * not persisted) and renders `InspectorResizeHandle` on the right-zone panel
 * instead of the fixed `w-95` (design.md §34-1b "Width", spec "Resizable
 * inspector"). Harness copied from App.inspector.test.tsx.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({ subs: [] as unknown[] }));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
    describePod: async (_clusterId: string, namespace: string, pod: string): Promise<PodDescribe> => ({
      ...structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]),
      name: pod,
      namespace,
    }),
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
    ),
    { op: "resyncDone" },
  ];
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas,
      status: { state: "live" },
    }),
  );
}

const POD = MOCK_PODS[1];
const OTHER = MOCK_PODS[2];

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const grid = () => within(zone("main")).getByTestId("pods-scroll");
const press = (key: string) => fireEvent.keyDown(grid(), { key });

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [POD, OTHER]);
  await screen.findByText(POD.name);
}

async function openInspector() {
  render(<App />);
  await connectTo("prod-eu-west");
  fireEvent.click(within(zone("main")).getByText(POD.name));
  press("Enter");
  await within(await waitFor(() => zone("right"))).findByTestId("inspector-status");
}

/** Inline px width of the right-zone panel (or the nearest wrapper that sets one). */
function panelWidthPx(): string | null {
  for (let el: HTMLElement | null = zone("right"); el !== null; el = el.parentElement) {
    if (el.style.width !== "") return el.style.width;
  }
  return null;
}

const handle = () => screen.getByTestId("inspector-resize-handle");

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
});

describe("App — inspector width + resize handle (CS-34-1b)", () => {
  it("renders a vertical separator at the default width 400 instead of the fixed w-95", async () => {
    await openInspector();
    expect(handle().getAttribute("role")).toBe("separator");
    expect(handle().getAttribute("aria-valuenow")).toBe("400");
    expect(panelWidthPx()).toBe("400px");
    expect(zone("right").className).not.toContain("w-95");
  });

  it("ArrowLeft widens by 16 px (live), ArrowRight narrows back", async () => {
    await openInspector();
    fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    fireEvent.keyUp(handle(), { key: "ArrowLeft" });
    expect(handle().getAttribute("aria-valuenow")).toBe("416");
    expect(panelWidthPx()).toBe("416px");
    fireEvent.keyDown(handle(), { key: "ArrowRight" });
    fireEvent.keyUp(handle(), { key: "ArrowRight" });
    expect(handle().getAttribute("aria-valuenow")).toBe("400");
    expect(panelWidthPx()).toBe("400px");
  });

  it("double-click resets to 400", async () => {
    await openInspector();
    fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    fireEvent.keyUp(handle(), { key: "ArrowLeft" });
    expect(panelWidthPx()).toBe("416px");
    fireEvent.doubleClick(handle());
    expect(handle().getAttribute("aria-valuenow")).toBe("400");
    expect(panelWidthPx()).toBe("400px");
  });

  it("clamps at 640", async () => {
    await openInspector();
    for (let i = 0; i < 20; i++) {
      fireEvent.keyDown(handle(), { key: "ArrowLeft" });
      fireEvent.keyUp(handle(), { key: "ArrowLeft" });
    }
    expect(handle().getAttribute("aria-valuenow")).toBe("640");
    expect(panelWidthPx()).toBe("640px");
  });
});
