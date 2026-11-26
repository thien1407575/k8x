/**
 * CS-16a acceptance — command registry, palette, `:` jump, namespace
 * switcher and `?` cheat-sheet wired in App
 * (openspec/changes/cs-16a-palette-registry/design.md §"App wiring";
 * ui-shell §5.1/§6.3/§13.11, UXR-3/15/22).
 *
 * `watchPods` is a controllable fake (same pattern as App.shell.test.tsx);
 * `listResourceTable` is faked for `v1/namespaces` (MOCK_TABLES has none);
 * everything else runs in mock mode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  nsMode: "ok" as "ok" | "forbidden",
  evilContext: false,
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
    listContexts: async () => {
      const list = await actual.listContexts();
      return fake.evilContext ? [...list, { ...list[0], name: EVIL, current: false }] : list;
    },
    listResourceTable: async (args: ListTableArgs) => {
      fake.tableCalls.push(args);
      if (args.resource !== "namespaces") return actual.listResourceTable(args);
      if (fake.nsMode === "forbidden") {
        throw { kind: "k8s", code: 403, reason: "forbidden", hint: "you cannot list namespaces" };
      }
      const row = (name: string) => ({ uid: `ns-${name}`, name, namespace: null, resourceVersion: "1", createdAt: null, cells: [name] });
      return {
        clusterId: args.clusterId,
        gvr: "v1/namespaces",
        namespaced: false,
        namespace: null,
        columns: [],
        rows: ["checkout", "default", "kube-system"].map(row),
        continueToken: null,
        resourceVersion: "1",
        remainingItemCount: null,
        truncatedRows: false,
        truncatedColumns: false,
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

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
const grid = () => within(zone("main")).getByTestId("pods-scroll");
const palette = () => screen.queryByTestId("command-palette");
const paletteInput = () => screen.getByTestId("palette-input") as HTMLInputElement;
const typeIn = (text: string) => fireEvent.change(paletteInput(), { target: { value: text } });
const enter = () => fireEvent.keyDown(paletteInput(), { key: "Enter" });
const winKey = (key: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(window, { key, ...mods });
const selectedTitle = (z: "main" | "bottom" | "right") =>
  tabsIn(z).find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? "";

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.tableCalls.length = 0;
  fake.nsMode = "ok";
  fake.evilContext = false;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — command palette (CS-16a)", () => {
  it("Ctrl+Shift+P opens the palette in command mode; Escape closes it and restores focus", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.click(within(zone("main")).getByText(POD.name));
    expect(document.activeElement).toBe(grid());
    expect(fireEvent.keyDown(grid(), { key: "P", ctrlKey: true, shiftKey: true })).toBe(false);
    expect(palette()).not.toBeNull();
    expect(paletteInput().value).toBe(">");
    expect(document.activeElement).toBe(paletteInput());
    fireEvent.keyDown(paletteInput(), { key: "Escape" });
    expect(palette()).toBeNull();
    expect(document.activeElement).toBe(grid());
  });

  it("Cmd+Shift+P works the same (macOS)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("p", { metaKey: true, shiftKey: true });
    expect(palette()).not.toBeNull();
  });

  it("runs a command from the palette (Close All Tabs)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("P", { ctrlKey: true, shiftKey: true });
    typeIn("> close all tabs");
    enter();
    expect(palette()).toBeNull();
    expect(tabsIn("main")).toHaveLength(0);
  });

  it("view-local commands are not offered by the palette", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("P", { ctrlKey: true, shiftKey: true });
    const keys = screen.getAllByTestId("palette-item").map((i) => i.getAttribute("data-key"));
    expect(keys).toContain("cmd:workbench.switchNamespace");
    expect(keys).not.toContain("cmd:table.filter");
    expect(keys).not.toContain("cmd:resource.openInspector");
  });
});

describe("App — namespace switcher Ctrl+Shift+O (UXR-3)", () => {
  it("opens `:ns ` with the cluster's namespaces and opens a Pods tab pinned to the choice", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(winKey("O", { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(paletteInput().value).toBe(":ns ");
    expect(await screen.findByText("kube-system")).toBeTruthy();
    expect(fake.tableCalls).toContainEqual(
      expect.objectContaining({ clusterId: "prod-eu-west", group: "", version: "v1", resource: "namespaces", namespace: null }),
    );
    typeIn(":ns kube");
    enter();
    expect(palette()).toBeNull();
    await waitFor(() => expect(last().args).toMatchObject({ clusterId: "prod-eu-west", namespace: "kube-system" }));
    expect(tabsIn("main")).toHaveLength(1); // CS-43: the focused tab is retargeted in place
    expect(selectedTitle("main")).toContain("Pods · kube-system");
  });

  it("choosing the current namespace again focuses the existing tab (dedupe)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("O", { ctrlKey: true, shiftKey: true });
    await screen.findByText("kube-system");
    typeIn(":ns checkout");
    enter();
    expect(tabsIn("main")).toHaveLength(1);
  });

  it("all namespaces goes through the normal watch path (UXR-10 gate applies)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("O", { ctrlKey: true, shiftKey: true });
    typeIn(":ns *");
    enter();
    await waitFor(() => expect(last().args).toMatchObject({ clusterId: "prod-eu-west", allNamespaces: true, allowLarge: false }));
    expect(selectedTitle("main")).toContain("Pods · all namespaces");
  });

  it("when listing is forbidden a typed namespace still works", async () => {
    fake.nsMode = "forbidden";
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("O", { ctrlKey: true, shiftKey: true });
    expect(await screen.findByText("Can't list namespaces — forbidden")).toBeTruthy();
    typeIn(":ns team-a");
    enter();
    await waitFor(() => expect(last().args).toMatchObject({ namespace: "team-a" }));
    expect(selectedTitle("main")).toContain("Pods · team-a");
  });

  it("is disabled before a cluster is connected (key still swallowed)", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    expect(winKey("O", { ctrlKey: true, shiftKey: true })).toBe(false);
    expect(palette()).toBeNull();
  });
});

describe("App — `:` jump (UXR-15)", () => {
  it("Ctrl+Shift+K opens `:ctx ` and switching goes through the normal connect flow", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("K", { ctrlKey: true, shiftKey: true });
    expect(paletteInput().value).toBe(":ctx ");
    const labels = screen.getAllByTestId("palette-item-label").map((l) => l.textContent);
    expect(labels).toEqual(["kind-k8x-test", "prod-eu-west"]);
    typeIn(":ctx kind");
    enter();
    await waitFor(() => expect(last().args).toMatchObject({ clusterId: "kind-k8x-test" }));
    expect((screen.getByTestId("context-picker") as HTMLSelectElement).value).toBe("kind-k8x-test");
  });

  it("context names are rendered as text only", async () => {
    fake.evilContext = true;
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("K", { ctrlKey: true, shiftKey: true });
    expect(within(palette() as HTMLElement).getByText(EVIL)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });

  it(":po focuses the existing Pods tab instead of opening a new one", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("P", { ctrlKey: true, shiftKey: true });
    typeIn(":po");
    enter();
    expect(palette()).toBeNull();
    expect(tabsIn("main")).toHaveLength(1);
    expect(subs()).toHaveLength(1);
  });

  it(":deploy opens a `resources` activity for the GVR in the main zone", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("P", { ctrlKey: true, shiftKey: true });
    typeIn(":deploy");
    expect(await screen.findByText("Deployment")).toBeTruthy();
    enter();
    expect(tabsIn("main")).toHaveLength(2);
    expect(selectedTitle("main")).toContain("Resources · apps/v1/deployments");
  });
});

describe("App — quick open Ctrl+P (§13.11)", () => {
  it("opens the palette empty (print is suppressed) and jumps to a resource type", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(winKey("p", { ctrlKey: true })).toBe(false);
    expect(paletteInput().value).toBe("");
    typeIn("cm");
    expect(await screen.findByText("ConfigMap")).toBeTruthy();
    enter();
    expect(selectedTitle("main")).toContain("Resources · v1/configmaps");
  });

  it("Ctrl+K stays unbound", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(winKey("k", { ctrlKey: true })).toBe(true);
    expect(palette()).toBeNull();
  });
});

describe("App — `?` cheat-sheet (UXR-22)", () => {
  it("from the grid: shows Global + Table + k9s notes; Escape returns focus to the grid", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.click(within(zone("main")).getByText(POD.name));
    fireEvent.keyDown(grid(), { key: "?", shiftKey: true });
    const sheet = screen.getByTestId("cheat-sheet");
    const headings = within(sheet)
      .getAllByTestId("cheat-section")
      .map((s) => s.getAttribute("aria-label"));
    expect(headings).toEqual(["Global", "Table", "Coming from k9s"]);
    expect(sheet.textContent).toContain("Ctrl+Shift+N");
    expect(sheet.textContent).toContain("Ctrl+Shift+O");
    expect(sheet.textContent).toContain("Ctrl+K");
    fireEvent.keyDown(screen.getByTestId("cheat-close"), { key: "Escape" });
    expect(screen.queryByTestId("cheat-sheet")).toBeNull();
    expect(document.activeElement).toBe(grid());
  });

  it("typing ? in the filter input does not open it", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const filter = screen.getByTestId("filter-input");
    filter.focus();
    fireEvent.keyDown(filter, { key: "?", shiftKey: true });
    expect(screen.queryByTestId("cheat-sheet")).toBeNull();
  });

  it("is also reachable from the palette", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    winKey("P", { ctrlKey: true, shiftKey: true });
    typeIn("> keyboard shortcuts");
    enter();
    expect(screen.getByTestId("cheat-sheet")).toBeTruthy();
  });
});
