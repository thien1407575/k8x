/**
 * CS-31 G2 fix round (DECISIONS #46) — App wiring fixes, implementer-owned
 * NEW tests (no existing test is edited):
 * - MED-2: `reloadLayout` / `confirmReset` cancel the pending debounced save
 *   BEFORE the IPC call — a reload within 500 ms of an edit never re-saves
 *   the old projection, a reset never recreates the reset entry.
 * - MED-1: applying a LayoutView replaces only the persisted projection —
 *   an unpinned tab and a live terminal tab (sessionId intact) survive a
 *   reload, appended after the restored tabs; the active tab is kept.
 * - LOW-5: `workbench.popOut` is a no-op when layoutRole === "popout".
 *
 * Same harness as App.layout.test.tsx (layoutIpc/windowIpc mocked, fixture
 * mode, real timers — the debounce is 500 ms) plus the recording TerminalView
 * fake of App.newTerminal.test.tsx (marks the session on mount).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import { LAYOUT_SAVE_DEBOUNCE_MS } from "./lib/shell/layout";
import type { Activity } from "./lib/shell/activity";

type Obj = Record<string, unknown>;
type TermView = { activity: Activity; unmounted: boolean };

const fake = vi.hoisted(() => ({
  view: null as unknown,
  reloadView: null as unknown,
  resetView: null as unknown,
  gets: 0,
  reloads: 0,
  resets: 0,
  saves: [] as unknown[],
  popOuts: [] as unknown[],
  redocks: [] as unknown[],
  takes: 0,
  seeds: [] as unknown[],
  intent: null as string | null,
  views: [] as TermView[],
}));

vi.mock("./lib/layout/layoutIpc", () => ({
  layoutGet: async () => {
    fake.gets += 1;
    return fake.view;
  },
  layoutReload: async () => {
    fake.reloads += 1;
    return fake.reloadView ?? fake.view;
  },
  layoutReset: async () => {
    fake.resets += 1;
    return fake.resetView ?? fake.view;
  },
  layoutSave: async (layout: unknown) => {
    fake.saves.push(layout);
    return { saved: true, reason: null };
  },
  layoutPopOut: async (seed: unknown) => {
    fake.popOuts.push(seed);
  },
  layoutRedock: async (seed: unknown) => {
    fake.redocks.push(seed);
  },
  layoutTakeSeed: async () => {
    fake.takes += 1;
    return fake.seeds.shift() ?? null; // one-shot, like Rust
  },
  onLayoutSeed: async () => () => undefined,
}));

vi.mock("./lib/window/windowIpc", () => ({
  openWindow: async () => ({ focusedExisting: false }),
  takeWindowIntent: async () => {
    const v = fake.intent;
    fake.intent = null; // one-shot, like Rust
    return v;
  },
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return { ...actual, watchPods: async () => ({ subscriptionId: "w-1", unwatch: async () => undefined }) };
});

// Recording terminal fake (App.newTerminal.test.tsx harness): marks the Rust
// session on mount so the tab is a LIVE session (closeRequiresConfirm).
vi.mock("./components/terminal/TerminalView", () => {
  function FakeTerminalView(props: { activity: Activity; onSession: (activityId: string, sessionId: string | null) => void }) {
    const { activity, onSession } = props;
    useEffect(() => {
      const view: TermView = { activity, unmounted: false };
      fake.views.push(view);
      onSession(activity.id, `t-${fake.views.length}`);
      return () => {
        view.unmounted = true;
      };
    }, []); // mount-only fake
    return <section data-testid="terminal-view" aria-label="Terminal" />;
  }
  return { TerminalView: FakeTerminalView, default: FakeTerminalView };
});

const CLUSTER = "prod-eu-west";
const SEED = { kind: "resources", namespace: "*", target: "apps/v1/statefulsets" };
const SEED_TITLE = "Resources · apps/v1/statefulsets";
const wireTab = (over: Obj = {}) => ({ kind: "resources", namespace: "*", target: "apps/v1/statefulsets", zone: "main", group: 0, ...over });
const wire = (over: Obj = {}) => ({ bottomVisible: true, rightVisible: true, split: null, tabs: [], ...over });
const view = (over: Obj = {}) => ({ role: "primary", status: "ok", layout: null, dropped: 0, generation: 1, ...over });

const sleep = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const mainTabs = () => within(zone("main")).queryAllByRole("tab");
const pinToggle = (tab: HTMLElement) => within(tab.parentElement as HTMLElement).getByTestId("tab-pin-toggle");
const tabNamed = (re: RegExp) => screen.findByRole("tab", { name: re });

async function bind() {
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: CLUSTER } });
  await waitFor(() => expect(screen.getByTestId("cluster-banner").textContent).toContain(CLUSTER));
  await waitFor(() => expect(fake.gets).toBeGreaterThan(0));
}

/** Run a palette command by (fuzzy) title. */
function runCommand(text: string) {
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  fireEvent.change(screen.getByTestId("palette-input"), { target: { value: `> ${text}` } });
  fireEvent.keyDown(screen.getByTestId("palette-input"), { key: "Enter" });
}

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.view = view();
  fake.reloadView = null;
  fake.resetView = null;
  fake.gets = 0;
  fake.reloads = 0;
  fake.resets = 0;
  fake.saves.length = 0;
  fake.popOuts.length = 0;
  fake.redocks.length = 0;
  fake.takes = 0;
  fake.seeds.length = 0;
  fake.intent = null;
  fake.views.length = 0;
});

describe("MED-2: reload/reset cancel the pending debounced save", () => {
  it("reload within 500 ms of an edit never re-saves the old projection", async () => {
    expect(LAYOUT_SAVE_DEBOUNCE_MS).toBe(500);
    fake.reloadView = view({ layout: wire({ tabs: [wireTab()] }), generation: 2 });
    render(<App />);
    await bind();
    await waitFor(() => expect(mainTabs().length).toBeGreaterThan(0));
    fireEvent.click(pinToggle(mainTabs()[0])); // schedules a save at +500 ms
    await sleep(150); // still inside the debounce window
    expect(fake.saves).toHaveLength(0);
    runCommand("reload layout");
    await waitFor(() => expect(fake.reloads).toBe(1));
    await tabNamed(new RegExp(`^${SEED_TITLE} \\(pinned\\)$`));
    await sleep(700); // outlast the original debounce fire time
    expect(fake.saves).toHaveLength(0);
  });

  it("reset within 500 ms of an edit never recreates the reset entry", async () => {
    fake.resetView = view({ layout: null, generation: 2 });
    render(<App />);
    await bind();
    await waitFor(() => expect(mainTabs().length).toBeGreaterThan(0));
    fireEvent.click(pinToggle(mainTabs()[0])); // schedules a save at +500 ms
    await sleep(150);
    expect(fake.saves).toHaveLength(0);
    runCommand("reset layout");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reset layout" }));
    await waitFor(() => expect(fake.resets).toBe(1));
    await sleep(700); // outlast the original debounce fire time
    expect(fake.saves).toHaveLength(0);
  });
});

describe("MED-1: reload keeps the non-persisted activities", () => {
  it("keeps an unpinned tab and the live terminal tab (session intact), restored tabs first, active tab kept", async () => {
    fake.reloadView = view({ layout: wire({ tabs: [wireTab()] }), generation: 2 });
    render(<App />);
    await bind();
    await waitFor(() => expect(mainTabs().length).toBeGreaterThan(0));
    // An unpinned resources tab (the fixture Pods tab stays unpinned too).
    fireEvent.click(await screen.findByTestId("nav-item-apps/v1/deployments"));
    await tabNamed(/Resources · apps\/v1\/deployments/);
    // A live terminal tab: the fake marks sessionId t-1 on mount.
    runCommand("New Terminal");
    await waitFor(() => expect(fake.views).toHaveLength(1));
    expect(fake.views[0].activity.kind).toBe("terminal");

    runCommand("reload layout");
    await waitFor(() => expect(fake.reloads).toBe(1));
    await tabNamed(new RegExp(`^${SEED_TITLE} \\(pinned\\)$`));

    // Kept: the unpinned Pods + resources tabs and the live terminal tab.
    expect(screen.getByRole("tab", { name: /Pods/ })).toBeTruthy();
    const deployments = screen.getByRole("tab", { name: /Resources · apps\/v1\/deployments/ });
    expect(deployments.getAttribute("data-pinned")).toBeNull();
    expect(within(zone("bottom")).getAllByRole("tab")).toHaveLength(1);
    // The terminal session was never unmounted/remounted (same activity id).
    expect(fake.views).toHaveLength(1);
    expect(fake.views[0].unmounted).toBe(false);
    // The active main tab survives the reload.
    expect(deployments.getAttribute("aria-selected")).toBe("true");
    // Restored tabs come first, kept tabs appended after.
    const names = mainTabs().map((t) => t.textContent ?? "");
    expect(names[0]).toContain("statefulsets");
    expect(names.some((n) => n.includes("deployments"))).toBe(true);
    // The reload itself is not a change: nothing is re-saved.
    await sleep(700);
    expect(fake.saves).toHaveLength(0);
  });
});

describe("LOW-5: workbench.popOut is a no-op in a pop-out window", () => {
  it("the palette Pop Out command neither pops out nor removes the tab", async () => {
    fake.view = view({ role: "popout" });
    fake.seeds.push(SEED);
    fake.intent = CLUSTER;
    render(<App />);
    await tabNamed(new RegExp(SEED_TITLE));
    runCommand("pop out");
    await sleep(150);
    expect(fake.popOuts).toHaveLength(0);
    expect(screen.getByRole("tab", { name: new RegExp(SEED_TITLE) })).toBeTruthy();
  });
});