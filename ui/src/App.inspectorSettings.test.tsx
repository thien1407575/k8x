/**
 * CS-34-3 [red] — App wires the Inspector settings into the right-zone panel
 * (design.md §34-3, spec "Resizable inspector": "The width SHALL be written to
 * settings once per gesture, not per frame"; ui-ux §8). Harness copied from
 * App.inspectorWidth.test.tsx (mock-mode settings store, `describePod` stubbed);
 * every `setSettings` call is recorded and delegated to the real mock store.
 * Planner-owned: READ-ONLY for implementers.
 *
 * Pinned: the saved `inspectorWidth` is the initial panel width; the resize handle's
 * `onCommit` (keyup / double-click) is the ONLY writer and sends exactly
 * `{ inspectorWidth: n }`; nothing is written on mount, on live key presses or when
 * a snapshot arrives; `inspectorPodLayout`, `inspectorSectionShortcuts` and
 * `inspectorPodRawJson` reach the Pod inspector (tablist / `aria-keyshortcuts` /
 * Raw JSON section).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings, type SettingsPatch } from "./lib/settings/settings";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({ subs: [] as unknown[], sets: [] as unknown[] }));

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

vi.mock("./lib/settings/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/settings/settings")>();
  return {
    ...actual,
    setSettings: async (patch: SettingsPatch) => {
      fake.sets.push(patch);
      return actual.setSettings(patch);
    },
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

function panelWidthPx(): string | null {
  for (let el: HTMLElement | null = zone("right"); el !== null; el = el.parentElement) {
    if (el.style.width !== "") return el.style.width;
  }
  return null;
}

const handle = () => screen.getByTestId("inspector-resize-handle");

/** Seed the mock settings store (the real store, wrapped), then forget the seeding write. */
async function seed(patch: SettingsPatch) {
  await seedSettings({ windowOnClusterSwitch: "keepTabs", ...patch });
  fake.sets.length = 0;
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.sets.length = 0;
});

describe("App — inspector width from settings (CS-34-3)", () => {
  it("starts at the saved width and writes nothing on mount", async () => {
    await seed({ inspectorWidth: 480 });
    await openInspector();
    await waitFor(() => expect(handle().getAttribute("aria-valuenow")).toBe("480"));
    expect(panelWidthPx()).toBe("480px");
    expect(fake.sets).toEqual([]);
  });

  it("a key press resizes live without writing; keyup commits exactly one patch", async () => {
    await seed({ inspectorWidth: 480 });
    await openInspector();
    await waitFor(() => expect(handle().getAttribute("aria-valuenow")).toBe("480"));
    fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    expect(handle().getAttribute("aria-valuenow")).toBe("496");
    expect(fake.sets).toEqual([]);
    fireEvent.keyUp(handle(), { key: "ArrowLeft" });
    await waitFor(() => expect(fake.sets).toEqual([{ inspectorWidth: 496 }]));
  });

  it("double-click resets to 400 with one patch", async () => {
    await seed({ inspectorWidth: 480 });
    await openInspector();
    await waitFor(() => expect(handle().getAttribute("aria-valuenow")).toBe("480"));
    fireEvent.doubleClick(handle());
    expect(handle().getAttribute("aria-valuenow")).toBe("400");
    await waitFor(() => expect(fake.sets).toEqual([{ inspectorWidth: 400 }]));
  });

  it("a held key writes once per gesture, not per repeat", async () => {
    await seed({});
    await openInspector();
    for (let i = 0; i < 3; i++) fireEvent.keyDown(handle(), { key: "ArrowLeft" });
    expect(handle().getAttribute("aria-valuenow")).toBe("448");
    expect(fake.sets).toEqual([]);
    fireEvent.keyUp(handle(), { key: "ArrowLeft" });
    await waitFor(() => expect(fake.sets).toEqual([{ inspectorWidth: 448 }]));
  });
});

describe("App — Pod inspector options from settings (CS-34-3)", () => {
  // CS-46 integrity-ack: the frame is always ONE tablist ("Inspector views"); the layout and
  // Raw JSON settings are no-ops, the section shortcuts select tab n.
  const frameTabs = () => within(within(zone("right")).getByRole("tablist", { name: "Inspector views" })).getAllByRole("tab");

  it("defaults: one tablist, no Sections jump bar, no shortcuts, no Raw JSON section", async () => {
    await seed({});
    await openInspector();
    const right = within(zone("right"));
    expect(right.queryByRole("navigation", { name: "Sections" })).toBeNull();
    expect(right.queryByRole("tablist", { name: "Sections" })).toBeNull(); // right-sidebar TabStrip is also a tablist (R-3-2)
    expect(right.queryByTestId("section-json")).toBeNull();
    expect(frameTabs()[0].hasAttribute("aria-keyshortcuts")).toBe(false);
  });

  it("inspectorPodLayout=tabs is a no-op: the same single tablist, no Sections tablist", async () => {
    await seed({ inspectorPodLayout: "tabs" });
    await openInspector();
    expect(await within(zone("right")).findByRole("tablist", { name: "Inspector views" })).toBeTruthy();
    expect(within(zone("right")).queryByRole("tablist", { name: "Sections" })).toBeNull();
    expect(within(zone("right")).queryByRole("navigation", { name: "Sections" })).toBeNull();
  });

  it("inspectorSectionShortcuts=true puts aria-keyshortcuts on the tabs", async () => {
    await seed({ inspectorSectionShortcuts: true });
    await openInspector();
    await waitFor(() => expect(frameTabs()[0].getAttribute("aria-keyshortcuts")).toBe("Alt+1"));
  });

  it("inspectorPodRawJson=true is a no-op: the manifest is the YAML tab, no Raw JSON section", async () => {
    await seed({ inspectorPodRawJson: true });
    await openInspector();
    expect(await within(zone("right")).findByRole("tab", { name: "YAML" })).toBeTruthy();
    expect(within(zone("right")).queryByTestId("section-json")).toBeNull();
  });
});
