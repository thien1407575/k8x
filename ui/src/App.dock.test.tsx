/**
 * CS-26-6 acceptance - panel pin / auto-hide wired into the App (design.md
 * R-26-9, feature.md F4/A4/A5, ui-ux.md "Panels"). Planner-owned - READ-ONLY
 * for implementers.
 *
 * Also depends on 26-0b (the three boolean settings on the wire): these tests
 * build their own snapshots with `workbenchSideBarPinned`,
 * `workbenchPanelPinned`, `workbenchAuxBarPinned` through a cast, so they
 * compile before 26-0b lands and fail at runtime until 26-0b + 26-6 are done.
 *
 * DOM contract (chosen by the planner, mirrors mockup v7; documented in
 * tasks.md "26-6 contracts"):
 * - `dock-<id>` wrapper (left only while a cluster is connected; bottom/right
 *   only while the zone has tabs) with `data-mode="docked|hidden|auto"` and
 *   `data-peek="true"` while the auto-hide overlay is open;
 * - `DockHeader` (`dock-header/pin/hide-<id>`) inside the panel; `DockRail`
 *   (`dock-rail-<id>`, `dock-show-<id>`) as a sibling when mode != docked;
 * - hover on the rail 150 ms -> peek; mouse-leave of `dock-<id>` 400 ms -> hide
 *   unless focus is inside; Esc / click outside / choosing an item also hide.
 * - pin toggle sends ONE key per `config_set`: left = workbenchSideBarPinned,
 *   bottom = workbenchPanelPinned, right = workbenchAuxBarPinned.
 *
 * Harness: as App.settings.test.tsx (settings adapter fake) + App.terminal
 * .test.tsx (`TerminalView` recording fake).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { Activity } from "./lib/shell/activity";
import type { SettingKey, SettingsSnapshot } from "./lib/settings/settings";
import { NAV_GROUP_IDS, NAV_GROUP_LABELS } from "./lib/nav/tree";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type View = { activity: Activity; visible: boolean; unmounted: boolean };
type Listener = (snapshot: SettingsSnapshot, keys: SettingKey[]) => void;
type Pins = { workbenchSideBarPinned: boolean; workbenchPanelPinned: boolean; workbenchAuxBarPinned: boolean };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  views: [] as unknown[],
  sets: [] as unknown[],
  snapshot: null as unknown,
  listener: null as unknown,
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

vi.mock("./components/terminal/TerminalView", () => {
  function FakeTerminalView(props: {
    activity: Activity;
    visible: boolean;
    onSession: (activityId: string, sessionId: string | null) => void;
  }) {
    const { activity, onSession } = props;
    useEffect(() => {
      const view: View = { activity, visible: props.visible, unmounted: false };
      fake.views.push(view);
      onSession(activity.id, `t-${fake.views.length}`);
      return () => {
        view.unmounted = true;
      };
    }, []); // mount-only fake
    return (
      <section className="terminal-view" data-testid="terminal-view">
        <textarea data-testid="fake-xterm" aria-label="Terminal input" />
      </section>
    );
  }
  return { TerminalView: FakeTerminalView, default: FakeTerminalView };
});

vi.mock("./lib/settings/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/settings/settings")>();
  return {
    ...actual,
    getSettings: async (): Promise<SettingsSnapshot> => structuredClone(fake.snapshot as SettingsSnapshot),
    setSettings: async (patch: Record<string, unknown>): Promise<SettingsSnapshot> => {
      fake.sets.push(patch);
      const cur = fake.snapshot as SettingsSnapshot;
      const values: Record<string, unknown> = { ...cur.values };
      for (const [k, v] of Object.entries(patch)) if (v != null) values[k] = v;
      fake.snapshot = { ...cur, values };
      return structuredClone(fake.snapshot as SettingsSnapshot);
    },
    onSettingsChanged: async (listener: Listener) => {
      fake.listener = listener;
      return () => {
        if (fake.listener === listener) fake.listener = null;
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const views = () => fake.views as View[];
const lastSub = () => subs()[subs().length - 1];
const POD = MOCK_PODS[1];
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const dock = (id: "left" | "bottom" | "right") => screen.getByTestId(`dock-${id}`);
const modeOf = (id: "left" | "bottom" | "right") => dock(id).getAttribute("data-mode");
const peeking = (id: "left" | "bottom" | "right") => dock(id).getAttribute("data-peek") === "true";
const winKey = (key: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(window, { key, ...mods });

function snapshot(pins: Partial<Pins> = {}): SettingsSnapshot {
  const values = {
    workbenchTheme: "auto",
    tableDensity: "compact",
    confirmTypedDelete: true,
    windowOnClusterSwitch: "newWindow",
    workbenchGroupColors: {},
    workbenchSideBarPinned: true,
    workbenchPanelPinned: true,
    workbenchAuxBarPinned: true,
    ...pins,
  };
  return { values, modified: [], warnings: [], writable: true } as unknown as SettingsSnapshot;
}

/** Simulate a `config-changed` broadcast from ANOTHER window. */
function broadcast(s: SettingsSnapshot, keys: string[]) {
  const l = fake.listener as Listener | null;
  if (l === null) throw new Error("App is not listening to settings changes");
  fake.snapshot = s;
  act(() => l(structuredClone(s), keys as SettingKey[]));
}

function sync(sub: Sub) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    { op: "upsert", uid: `uid-${POD.name}`, resourceVersion: "1", createdAt: null, row: POD },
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

async function connected() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs()).toHaveLength(1));
  sync(lastSub());
  await screen.findByText(POD.name);
  await waitFor(() => expect(fake.listener).not.toBeNull());
}

/** Connected + one bottom terminal (the bottom dock exists once it has a tab). */
async function withTerminal() {
  await connected();
  winKey("P", { ctrlKey: true, shiftKey: true });
  const input = screen.getByTestId("palette-input");
  fireEvent.change(input, { target: { value: ">Toggle Terminal" } });
  fireEvent.keyDown(input, { key: "Enter" });
  await waitFor(() => expect(views()).toHaveLength(1));
  await screen.findByTestId("dock-bottom");
}

/** Connected + the pod's inspector in the right zone (the right dock exists once it has a tab). */
async function withInspector() {
  await connected();
  fireEvent.click(within(zone("main")).getByText(POD.name));
  fireEvent.keyDown(within(zone("main")).getByTestId("pods-scroll"), { key: "Enter" });
  await within(zone("right")).findByTestId("inspector-status");
  await screen.findByTestId("dock-right");
}

const aliveAll = () => views().every((v) => !v.unmounted);

beforeEach(() => {
  fake.subs.length = 0;
  fake.views.length = 0;
  fake.sets.length = 0;
  fake.listener = null;
  fake.snapshot = snapshot();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("App - dock defaults and pin persistence (CS-26-6, A4)", () => {
  it("all three panels start docked (pinned) with header buttons; absent keys default to pinned", async () => {
    await withTerminal();
    expect(modeOf("bottom")).toBe("docked");
    expect(modeOf("left")).toBe("docked");
    const pin = screen.getByTestId("dock-pin-bottom");
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    expect(pin.getAttribute("aria-label")).toBe("Unpin Terminal · Logs");
    expect(screen.getByTestId("dock-hide-bottom").getAttribute("aria-label")).toBe("Hide Terminal · Logs");
    expect(screen.getByTestId("dock-pin-left").getAttribute("aria-label")).toBe("Unpin Resources");
    expect(screen.queryByTestId("dock-rail-bottom")).toBeNull();
    expect(fake.sets).toEqual([]);
  });

  it("bottom pin toggle writes ONLY workbenchPanelPinned and flips to auto-hide and back", async () => {
    await withTerminal();
    fireEvent.click(screen.getByTestId("dock-pin-bottom"));
    await waitFor(() => expect(fake.sets).toEqual([{ workbenchPanelPinned: false }]));
    await waitFor(() => expect(modeOf("bottom")).toBe("auto"));
    const pin = screen.getByTestId("dock-pin-bottom");
    expect(pin.getAttribute("aria-pressed")).toBe("false");
    expect(pin.getAttribute("aria-label")).toBe("Pin Terminal · Logs");
    expect(modeOf("left")).toBe("docked");

    fireEvent.click(pin);
    await waitFor(() => expect(fake.sets).toEqual([{ workbenchPanelPinned: false }, { workbenchPanelPinned: true }]));
    await waitFor(() => expect(modeOf("bottom")).toBe("docked"));
  });

  it("left pin toggle writes ONLY workbenchSideBarPinned", async () => {
    await connected();
    fireEvent.click(screen.getByTestId("dock-pin-left"));
    await waitFor(() => expect(fake.sets).toEqual([{ workbenchSideBarPinned: false }]));
    await waitFor(() => expect(modeOf("left")).toBe("auto"));
  });

  // CS-46 integrity-ack (design §7, ops ruling): the right dock has no Pin (the inspector frame
  // owns Close, the dock Pin duplicate is not rendered). No other control writes
  // workbenchAuxBarPinned, so that write assertion is dropped for the right dock only.
  it("the right dock has no Pin (design §7): nothing to toggle, nothing written", async () => {
    await withInspector();
    expect(screen.queryByTestId("dock-pin-right")).toBeNull();
    expect(screen.getByTestId("dock-hide-right")).toBeTruthy();
    expect(modeOf("right")).toBe("docked");
    expect(fake.sets).toEqual([]);
  });

  it("another window's config-changed flips the mode without writing anything", async () => {
    await withTerminal();
    broadcast(snapshot({ workbenchPanelPinned: false }), ["workbench.panel.pinned"]);
    expect(modeOf("bottom")).toBe("auto");
    expect(modeOf("left")).toBe("docked");
    broadcast(snapshot({ workbenchPanelPinned: false, workbenchSideBarPinned: false }), ["workbench.sideBar.pinned"]);
    expect(modeOf("left")).toBe("auto");
    broadcast(snapshot(), ["workbench.panel.pinned", "workbench.sideBar.pinned"]);
    expect(modeOf("bottom")).toBe("docked");
    expect(modeOf("left")).toBe("docked");
    expect(fake.sets).toEqual([]);
  });
});

describe("App - hide, rails and the keep-mounted rule (CS-26-6)", () => {
  it("Hide collapses a pinned panel to a rail; Show restores; nothing is persisted; shells keep running", async () => {
    await withTerminal();
    fireEvent.click(screen.getByTestId("dock-hide-bottom"));
    expect(modeOf("bottom")).toBe("hidden");
    expect(fake.sets).toEqual([]);
    expect(aliveAll()).toBe(true);
    expect(screen.getAllByTestId("terminal-view")).toHaveLength(1);
    const rail = screen.getByRole("group", { name: "Terminal · Logs rail" });
    fireEvent.click(within(rail).getByRole("button", { name: "Show Terminal · Logs" }));
    expect(modeOf("bottom")).toBe("docked");
    expect(aliveAll()).toBe(true);
    expect(views()).toHaveLength(1);
  });

  it("the panel chords (Ctrl+J, Ctrl+B) still toggle and keep their meaning", async () => {
    await withTerminal();
    expect(winKey("j", { ctrlKey: true })).toBe(false);
    await waitFor(() => expect(zone("bottom").hidden).toBe(true));
    expect(aliveAll()).toBe(true);
    expect(winKey("j", { ctrlKey: true })).toBe(false);
    await waitFor(() => expect(zone("bottom").hidden).toBe(false));
    expect(winKey("b", { ctrlKey: true })).toBe(false);
  });

  it("no rail for a panel without tabs, even when unpinned (right zone empty)", async () => {
    await connected();
    broadcast(snapshot({ workbenchAuxBarPinned: false, workbenchPanelPinned: false }), [
      "workbench.auxBar.pinned",
      "workbench.panel.pinned",
    ]);
    expect(screen.queryByTestId("dock-right")).toBeNull();
    expect(screen.queryByTestId("dock-rail-right")).toBeNull();
    expect(screen.queryByTestId("dock-bottom")).toBeNull();
    expect(screen.queryByTestId("dock-rail-bottom")).toBeNull();
  });

  it("unpinned bottom keeps the terminal mounted and alive while collapsed to its rail", async () => {
    await withTerminal();
    broadcast(snapshot({ workbenchPanelPinned: false }), ["workbench.panel.pinned"]);
    expect(modeOf("bottom")).toBe("auto");
    expect(peeking("bottom")).toBe(false);
    expect(screen.getByTestId("dock-rail-bottom")).toBeTruthy();
    expect(screen.getAllByTestId("terminal-view")).toHaveLength(1);
    expect(screen.getByTestId("fake-xterm")).toBeTruthy();
    expect(aliveAll()).toBe(true);
    expect(views()).toHaveLength(1);
  });

  it("unpinned left shows one rail button per group colour, in sidebar order", async () => {
    await connected();
    broadcast(snapshot({ workbenchSideBarPinned: false }), ["workbench.sideBar.pinned"]);
    expect(modeOf("left")).toBe("auto");
    const rail = screen.getByRole("group", { name: "Resources rail" });
    const names = within(rail)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(NAV_GROUP_IDS.map((id) => NAV_GROUP_LABELS[id]));
  });
});

describe("App - auto-hide timings, focus guard, Esc, click outside (CS-26-6, A5)", () => {
  async function unpinnedBottom() {
    await withTerminal();
    broadcast(snapshot({ workbenchPanelPinned: false }), ["workbench.panel.pinned"]);
    expect(modeOf("bottom")).toBe("auto");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  }
  const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

  it("hovering the rail peeks only after 150 ms; leaving hides only after 400 ms", async () => {
    await unpinnedBottom();
    fireEvent.mouseEnter(screen.getByTestId("dock-rail-bottom"));
    advance(149);
    expect(peeking("bottom")).toBe(false);
    advance(1);
    expect(peeking("bottom")).toBe(true);

    fireEvent.mouseLeave(dock("bottom"));
    advance(399);
    expect(peeking("bottom")).toBe(true);
    advance(1);
    expect(peeking("bottom")).toBe(false);
    expect(aliveAll()).toBe(true);
  });

  it("leaving the rail before 150 ms cancels the peek; re-entering the panel cancels a pending hide", async () => {
    await unpinnedBottom();
    const rail = screen.getByTestId("dock-rail-bottom");
    fireEvent.mouseEnter(rail);
    advance(100);
    fireEvent.mouseLeave(rail);
    advance(500);
    expect(peeking("bottom")).toBe(false);

    fireEvent.mouseEnter(rail);
    advance(150);
    expect(peeking("bottom")).toBe(true);
    fireEvent.mouseLeave(dock("bottom"));
    advance(300);
    fireEvent.mouseEnter(dock("bottom"));
    advance(1000);
    expect(peeking("bottom")).toBe(true);
  });

  it("never hides while focus is inside the panel (typing in a terminal); hides once focus leaves", async () => {
    await unpinnedBottom();
    fireEvent.mouseEnter(screen.getByTestId("dock-rail-bottom"));
    advance(150);
    expect(peeking("bottom")).toBe(true);
    const xterm = within(zone("bottom")).getByTestId("fake-xterm");
    xterm.focus();
    expect(document.activeElement).toBe(xterm);

    fireEvent.mouseLeave(dock("bottom"));
    advance(5000);
    expect(peeking("bottom")).toBe(true);
    expect(aliveAll()).toBe(true);

    xterm.blur();
    fireEvent.mouseLeave(dock("bottom"));
    advance(400);
    expect(peeking("bottom")).toBe(false);
  });

  it("Esc on a panel control closes the overlay and returns focus to the rail; Esc inside the terminal passes through", async () => {
    await unpinnedBottom();
    fireEvent.mouseEnter(screen.getByTestId("dock-rail-bottom"));
    advance(150);
    expect(peeking("bottom")).toBe(true);

    const xterm = within(zone("bottom")).getByTestId("fake-xterm");
    xterm.focus();
    // Esc belongs to the shell while a terminal has focus: not handled, not prevented.
    expect(fireEvent.keyDown(xterm, { key: "Escape" })).toBe(true);
    expect(peeking("bottom")).toBe(true);

    const pin = screen.getByTestId("dock-pin-bottom");
    pin.focus();
    fireEvent.keyDown(pin, { key: "Escape" });
    expect(peeking("bottom")).toBe(false);
    expect(screen.getByTestId("dock-rail-bottom").contains(document.activeElement)).toBe(true);
  });

  it("a click outside the panel closes the overlay", async () => {
    await unpinnedBottom();
    fireEvent.mouseEnter(screen.getByTestId("dock-rail-bottom"));
    advance(150);
    expect(peeking("bottom")).toBe(true);
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.mouseDown(zone("main"));
    expect(peeking("bottom")).toBe(false);
  });

  it("clicking a rail item peeks at once (no 150 ms wait)", async () => {
    await unpinnedBottom();
    const rail = screen.getByTestId("dock-rail-bottom");
    fireEvent.click(within(rail).getAllByRole("button")[0]);
    expect(peeking("bottom")).toBe(true);
  });
});

describe("App - left dock auto-hide: choosing an item hides the overlay (CS-26-6)", () => {
  it("a sidebar click inside the peeked overlay opens the resource and closes the overlay", async () => {
    await connected();
    broadcast(snapshot({ workbenchSideBarPinned: false }), ["workbench.sideBar.pinned"]);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.mouseEnter(screen.getByTestId("dock-rail-left"));
    act(() => void vi.advanceTimersByTime(150));
    expect(peeking("left")).toBe(true);
    const item = within(dock("left")).getAllByRole("treeitem").find((el) => el.getAttribute("data-testid")?.startsWith("nav-item-"));
    expect(item).toBeDefined();
    fireEvent.click(item as HTMLElement);
    expect(peeking("left")).toBe(false);
  });
});
