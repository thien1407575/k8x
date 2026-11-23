/**
 * CS-31 (31-3 wiring pass) acceptance — layout wiring in App: load on bind,
 * debounced save, seed adoption (security-design condition LOW-4), pop-out /
 * re-dock, pop-out chrome, toasts and the palette commands (design.md §4/§5,
 * feature.md B1/B4/B6/B10-B16 + §6 texts, ui-ux.md §3-§5). Planner-owned —
 * READ-ONLY for implementers (escalate after 2 CI failures).
 *
 * IPC goes ONLY through `lib/layout/layoutIpc` (mocked here, incl. the additive
 * `onLayoutSeed`) and `lib/window/windowIpc` (mocked: a pop-out boots through
 * the CS-23 intent). Fixture mode otherwise, like App.window.test.tsx.
 *
 * Pinned UI contract (tasks.md OQ-22/OQ-25 - the App has no toast system, R6):
 * - toasts: `data-testid="layout-toast"`, `role="status"`, static text only;
 *   the defaulted toast holds buttons "Reload layout" / "Reset layout";
 * - reset confirmation: `role="dialog"` `aria-modal="true"`, text "Reset the
 *   saved layout for <context>?", initial focus on "Cancel", confirm button
 *   "Reset layout";
 * - pop-out window chrome: banner + one main strip + a "Re-dock" button; no
 *   `nav-sidebar` / `nav-rail` / `zone-bottom` / `zone-right`;
 * - a pop-out tab is removed from the source only AFTER `layoutPopOut` resolves.
 * Timing uses real timers (waitFor / short sleeps): the debounce is 500 ms.
 */
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import { LAYOUT_SAVE_DEBOUNCE_MS } from "./lib/shell/layout";

type Obj = Record<string, unknown>;

const fake = vi.hoisted(() => ({
  view: null as unknown,
  reloadView: null as unknown,
  resetView: null as unknown,
  gets: 0,
  reloads: 0,
  resets: 0,
  saves: [] as unknown[],
  saveImpl: null as null | ((layout: unknown) => Promise<unknown>),
  popOuts: [] as unknown[],
  popOutImpl: null as null | (() => Promise<void>),
  redocks: [] as unknown[],
  redockImpl: null as null | (() => Promise<void>),
  takes: 0,
  seeds: [] as unknown[],
  handlers: [] as Array<() => void>,
  unlistened: 0,
  listenGate: null as null | Promise<void>,
  intent: null as string | null,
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
    return fake.saveImpl ? fake.saveImpl(layout) : { saved: true, reason: null };
  },
  layoutPopOut: async (seed: unknown) => {
    fake.popOuts.push(seed);
    if (fake.popOutImpl) await fake.popOutImpl();
  },
  layoutRedock: async (seed: unknown) => {
    fake.redocks.push(seed);
    if (fake.redockImpl) await fake.redockImpl();
  },
  layoutTakeSeed: async () => {
    fake.takes += 1;
    return fake.seeds.shift() ?? null; // one-shot, like Rust
  },
  onLayoutSeed: async (handler: () => void) => {
    fake.handlers.push(handler);
    if (fake.listenGate) await fake.listenGate;
    return () => {
      fake.unlistened += 1;
    };
  },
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

const CLUSTER = "prod-eu-west";
const SEED = { kind: "resources", namespace: "*", target: "apps/v1/statefulsets" };
const SEED_TITLE = "Resources · apps/v1/statefulsets";
const wireTab = (over: Obj = {}) => ({ kind: "resources", namespace: "*", target: "apps/v1/statefulsets", zone: "main", group: 0, ...over });
const wire = (over: Obj = {}) => ({ bottomVisible: true, rightVisible: true, split: null, tabs: [], ...over });
const view = (over: Obj = {}) => ({ role: "primary", status: "ok", layout: null, dropped: 0, generation: 1, ...over });

const sleep = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const winKey = (key: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(window, { key, ...mods });
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const mainTabs = () => within(zone("main")).queryAllByRole("tab");
const pinToggle = (tab: HTMLElement) => within(tab.parentElement as HTMLElement).getByTestId("tab-pin-toggle");
const toasts = () => screen.queryAllByTestId("layout-toast");
const toastText = () => toasts().map((t) => t.textContent ?? "").join(" | ");
const tabNamed = (re: RegExp) => screen.findByRole("tab", { name: re });

async function bind(name = CLUSTER) {
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(screen.getByTestId("cluster-banner").textContent).toContain(name));
}

/** Run a palette command by (fuzzy) title. */
function runCommand(text: string) {
  winKey("P", { ctrlKey: true, shiftKey: true });
  fireEvent.change(screen.getByTestId("palette-input"), { target: { value: `> ${text}` } });
  fireEvent.keyDown(screen.getByTestId("palette-input"), { key: "Enter" });
}

/** Menu item of a tab (right-click opens the actions menu). */
function tabMenuItem(tab: HTMLElement, name: string): HTMLElement {
  fireEvent.contextMenu(tab);
  return within(screen.getByRole("menu")).getByRole("menuitem", { name });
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
  fake.saveImpl = null;
  fake.popOuts.length = 0;
  fake.popOutImpl = null;
  fake.redocks.length = 0;
  fake.redockImpl = null;
  fake.takes = 0;
  fake.seeds.length = 0;
  fake.handlers.length = 0;
  fake.unlistened = 0;
  fake.listenGate = null;
  fake.intent = null;
});

describe("load on bind (B1, B14)", () => {
  it("asks for the layout after the window binds and restores the pinned tabs it returns", async () => {
    fake.view = view({ layout: wire({ tabs: [wireTab()] }) });
    render(<App />);
    await bind();
    await waitFor(() => expect(fake.gets).toBeGreaterThan(0));
    const restored = await tabNamed(new RegExp(`^${SEED_TITLE} \\(pinned\\)$`));
    expect(restored.getAttribute("data-pinned")).toBe("true");
    expect(restored.getAttribute("data-stale")).toBeNull(); // restored on the window's own cluster
  });

  it("a null layout (nothing saved) changes nothing: no restored tab, no toast", async () => {
    render(<App />);
    await bind();
    await waitFor(() => expect(fake.gets).toBeGreaterThan(0));
    await sleep(100);
    expect(screen.queryByRole("tab", { name: new RegExp(SEED_TITLE) })).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it("restores the split: two regions, the divider at the stored ratio, group-1 tab in the second region", async () => {
    fake.view = view({
      layout: wire({
        split: { orientation: "horizontal", ratio: 400 },
        tabs: [wireTab(), wireTab({ target: "apps/v1/daemonsets", group: 1 })],
      }),
    });
    render(<App />);
    await bind();
    const second = await screen.findByRole("region", { name: "Main group 2" });
    expect(within(second).getByRole("tab", { name: /apps\/v1\/daemonsets/ })).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Main group 1" })).getByRole("tab", { name: /apps\/v1\/statefulsets/ })).toBeTruthy();
    expect(screen.getByRole("separator", { name: "Resize main groups" }).getAttribute("aria-valuenow")).toBe("40");
  });
});

describe("toasts (feature §5/§6) - static text, never file content or paths", () => {
  it("defaulted: message + Reload layout / Reset layout; Reload re-reads and clears the toast on success", async () => {
    fake.view = view({ status: "defaulted" });
    fake.reloadView = view({ status: "ok", generation: 2 });
    render(<App />);
    await bind();
    const msg = "The layout file could not be read, so the default layout is shown. Fix or delete layout.json, then run Reload layout.";
    await screen.findByText(msg);
    const toast = screen.getByText(msg).closest('[data-testid="layout-toast"]') as HTMLElement;
    expect(toast.getAttribute("role")).toBe("status");
    fireEvent.click(within(toast).getByRole("button", { name: "Reload layout" }));
    await waitFor(() => expect(fake.reloads).toBe(1));
    await waitFor(() => expect(screen.queryByText(msg)).toBeNull());
  });

  it("the Reset layout action of the toast opens the confirmation - it never resets directly", async () => {
    fake.view = view({ status: "defaulted" });
    render(<App />);
    await bind();
    const toast = (await screen.findAllByTestId("layout-toast"))[0];
    fireEvent.click(within(toast).getByRole("button", { name: "Reset layout" }));
    expect(await screen.findByRole("dialog")).toBeTruthy();
    expect(fake.resets).toBe(0);
  });

  it("read-only (newer file version): the newer-version message", async () => {
    fake.view = view({ status: "readOnly" });
    render(<App />);
    await bind();
    await screen.findByText(
      "layout.json was written by a newer version of k8x. The default layout is shown and your changes will not be saved.",
    );
  });

  it("partially restored: counts the ignored entries; zero dropped shows nothing", async () => {
    fake.view = view({ dropped: 3, layout: wire() });
    const first = render(<App />);
    await bind();
    await screen.findByText("3 layout entries were ignored because they were not valid.");
    first.unmount();
    fake.view = view({ dropped: 0, layout: wire() });
    render(<App />);
    await bind();
    await waitFor(() => expect(fake.gets).toBeGreaterThan(1));
    await sleep(100);
    expect(toasts()).toEqual([]);
  });
});

describe("debounced save (design §5 'Save wiring')", () => {
  const firstTab = () => mainTabs()[0];

  async function ready() {
    render(<App />);
    await bind();
    await waitFor(() => expect(mainTabs().length).toBeGreaterThan(0));
    await waitFor(() => expect(fake.gets).toBeGreaterThan(0));
  }

  it("a change of the persisted projection saves ONCE, after the 500 ms debounce, with the whitelist shape", async () => {
    expect(LAYOUT_SAVE_DEBOUNCE_MS).toBe(500);
    await ready();
    await sleep(100);
    expect(fake.saves).toHaveLength(0); // the load itself is not a change
    const t0 = performance.now();
    fireEvent.click(pinToggle(firstTab()));
    await sleep(150);
    expect(fake.saves).toHaveLength(0);
    await waitFor(() => expect(fake.saves).toHaveLength(1), { timeout: 2500 });
    expect(performance.now() - t0).toBeGreaterThanOrEqual(450);
    const saved = fake.saves[0] as { tabs: Obj[]; bottomVisible: boolean; rightVisible: boolean; split: unknown };
    expect(saved.tabs.length).toBeGreaterThan(0);
    for (const tab of saved.tabs) expect(Object.keys(tab).sort()).toEqual(["group", "kind", "namespace", "target", "zone"]);
    expect(saved.split).toBeNull();
    expect(JSON.stringify(saved)).not.toContain(CLUSTER);
  });

  it("further changes inside the window restart the debounce: one save carries all of them", async () => {
    await ready();
    fireEvent.click(pinToggle(firstTab()));
    await sleep(300);
    runCommand("split right");
    await sleep(300);
    expect(fake.saves).toHaveLength(0);
    await waitFor(() => expect(fake.saves).toHaveLength(1), { timeout: 2500 });
    await sleep(700);
    expect(fake.saves).toHaveLength(1);
    expect((fake.saves[0] as Obj).split).toEqual({ orientation: "horizontal", ratio: 500 });
  });

  it("an identical projection does not save again (deep-equal): pin then unpin-and-repin inside one window", async () => {
    await ready();
    fireEvent.click(pinToggle(firstTab()));
    await waitFor(() => expect(fake.saves).toHaveLength(1), { timeout: 2500 });
    fireEvent.click(pinToggle(firstTab()));
    fireEvent.click(pinToggle(firstTab()));
    await sleep(900);
    expect(fake.saves).toHaveLength(1);
  });

  it("a saved:false outcome is silent (not owner / unbound / read-only)", async () => {
    fake.saveImpl = async () => ({ saved: false, reason: "notOwner" });
    await ready();
    fireEvent.click(pinToggle(firstTab()));
    await waitFor(() => expect(fake.saves).toHaveLength(1), { timeout: 2500 });
    await sleep(100);
    expect(toasts()).toEqual([]);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("a failed save shows the static message and never echoes the cause", async () => {
    fake.saveImpl = async () => {
      throw { kind: "io", message: "EACCES C:\\Users\\someone\\AppData\\k8x\\layout.json secret-token" };
    };
    await ready();
    fireEvent.click(pinToggle(firstTab()));
    await screen.findByText("Could not save the layout. It will be tried again after your next change.", undefined, { timeout: 2500 });
    expect(toastText()).not.toMatch(/EACCES|someone|secret-token|layout\.json/);
  });

  it("unmounting with nothing pending saves nothing", async () => {
    const view1 = render(<App />);
    await bind();
    await waitFor(() => expect(fake.gets).toBeGreaterThan(0));
    await sleep(100);
    view1.unmount();
    await sleep(700);
    expect(fake.saves).toHaveLength(0);
  });
});

describe("debounced save - flush on unmount (own render handle)", () => {
  it("flushes a pending change synchronously on unmount, exactly once", async () => {
    const handle = render(<App />);
    await bind();
    await waitFor(() => expect(mainTabs().length).toBeGreaterThan(0));
    await waitFor(() => expect(fake.gets).toBeGreaterThan(0));
    fireEvent.click(pinToggle(mainTabs()[0]));
    expect(fake.saves).toHaveLength(0);
    handle.unmount();
    expect(fake.saves).toHaveLength(1);
    await sleep(700);
    expect(fake.saves).toHaveLength(1);
  });
});

describe("seed adoption (LOW-4)", () => {
  it("takes the seed once on mount, listens once, and the unlisten runs on unmount", async () => {
    const handle = render(<App />);
    await screen.findByTestId("context-picker");
    await waitFor(() => expect(fake.takes).toBe(1));
    await waitFor(() => expect(fake.handlers).toHaveLength(1));
    await sleep(100);
    expect(fake.takes).toBe(1);
    expect(fake.unlistened).toBe(0);
    handle.unmount();
    await waitFor(() => expect(fake.unlistened).toBe(1));
  });

  it("an unmount before the listen promise settles still unlistens once it does (no leaked listener)", async () => {
    let open: () => void = () => undefined;
    fake.listenGate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const handle = render(<App />);
    await waitFor(() => expect(fake.handlers).toHaveLength(1));
    handle.unmount();
    expect(fake.unlistened).toBe(0);
    await act(async () => open());
    await waitFor(() => expect(fake.unlistened).toBe(1));
  });

  it("StrictMode double effects leave exactly one live listener and adopt a seed once", async () => {
    fake.seeds.push(SEED);
    fake.intent = CLUSTER;
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await tabNamed(new RegExp(SEED_TITLE));
    await sleep(150);
    expect(fake.handlers.length - fake.unlistened).toBe(1);
    expect(screen.getAllByRole("tab", { name: new RegExp(SEED_TITLE) })).toHaveLength(1);
  });

  it("a seed taken on mount waits for the binding, then opens ONE tab on the window's cluster", async () => {
    fake.seeds.push(SEED);
    fake.view = view({ role: "popout" });
    fake.intent = CLUSTER; // how a pop-out boots (CS-23 window_take_intent -> connect)
    render(<App />);
    const tab = await tabNamed(new RegExp(SEED_TITLE));
    expect(tab.getAttribute("data-stale")).toBeNull();
    await sleep(100);
    expect(screen.getAllByRole("tab", { name: new RegExp(SEED_TITLE) })).toHaveLength(1);
    expect(fake.takes).toBe(1);
  });

  it("every k8x://layout-seed event takes again: a seed is adopted, null is a no-op, nothing is re-applied", async () => {
    render(<App />);
    await bind();
    await waitFor(() => expect(fake.handlers).toHaveLength(1));
    const before = mainTabs().length;
    const fire = () => act(async () => fake.handlers[fake.handlers.length - 1]());

    await fire(); // empty queue: null result
    await waitFor(() => expect(fake.takes).toBe(2));
    expect(mainTabs()).toHaveLength(before);
    expect(toasts()).toEqual([]);

    fake.seeds.push(SEED);
    await fire();
    const adopted = await tabNamed(new RegExp(SEED_TITLE));
    expect(fake.takes).toBe(3);
    expect(mainTabs()).toHaveLength(before + 1);

    fireEvent.click(within(adopted.parentElement as HTMLElement).getByTestId("tab-close"));
    await waitFor(() => expect(screen.queryByRole("tab", { name: new RegExp(SEED_TITLE) })).toBeNull());
    await fire(); // one-shot: the seed is gone, the closed tab must not come back
    await waitFor(() => expect(fake.takes).toBe(4));
    await sleep(100);
    expect(screen.queryByRole("tab", { name: new RegExp(SEED_TITLE) })).toBeNull();
  });

  it("an event while the window is still unbound holds the seed until the binding", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    await waitFor(() => expect(fake.handlers).toHaveLength(1));
    fake.seeds.push(SEED);
    await act(async () => fake.handlers[0]());
    await waitFor(() => expect(fake.takes).toBe(2));
    expect(screen.queryByRole("tab", { name: new RegExp(SEED_TITLE) })).toBeNull();
    await bind();
    await tabNamed(new RegExp(SEED_TITLE));
  });
});

describe("pop out (B10, T6)", () => {
  async function withResourcesTab() {
    render(<App />);
    await bind();
    fireEvent.click(await screen.findByTestId("nav-item-apps/v1/deployments"));
    return tabNamed(/Resources · apps\/v1\/deployments/);
  }

  it("sends exactly kind/namespace/target of the tab and removes it from this window after Rust accepted", async () => {
    let release: () => void = () => undefined;
    fake.popOutImpl = () => new Promise<void>((resolve) => (release = resolve));
    const tab = await withResourcesTab();
    fireEvent.click(tabMenuItem(tab, "Pop out"));
    await waitFor(() => expect(fake.popOuts).toHaveLength(1));
    expect(fake.popOuts[0]).toEqual({ kind: "resources", namespace: expect.any(String), target: "apps/v1/deployments" });
    expect(screen.getByRole("tab", { name: /Resources · apps\/v1\/deployments/ })).toBeTruthy(); // not removed while pending
    await act(async () => release());
    await waitFor(() => expect(screen.queryByRole("tab", { name: /Resources · apps\/v1\/deployments/ })).toBeNull());
  });

  it("a refusal keeps the tab and shows the static message; an unexpected failure never echoes its text", async () => {
    const cap = "Window limit reached (16). Close a window to open another.";
    fake.popOutImpl = async () => {
      throw { kind: "invalid", message: cap };
    };
    const tab = await withResourcesTab();
    fireEvent.click(tabMenuItem(tab, "Pop out"));
    await screen.findByText(cap);
    expect(screen.getByRole("tab", { name: /Resources · apps\/v1\/deployments/ })).toBeTruthy();

    fake.popOutImpl = async () => {
      throw new Error(`boom ${CLUSTER} secret-token`);
    };
    fireEvent.click(tabMenuItem(screen.getByRole("tab", { name: /Resources · apps\/v1\/deployments/ }), "Pop out"));
    await waitFor(() => expect(fake.popOuts).toHaveLength(2));
    await sleep(50);
    expect(toastText()).not.toMatch(/secret-token|boom/);
    expect(screen.getByRole("tab", { name: /Resources · apps\/v1\/deployments/ })).toBeTruthy();
  });

  it("popping out a pinned tab warns that it will not be restored (OQ-4)", async () => {
    const tab = await withResourcesTab();
    fireEvent.click(pinToggle(tab));
    fireEvent.click(tabMenuItem(screen.getByRole("tab", { name: /Resources · apps\/v1\/deployments/ }), "Pop out"));
    await waitFor(() => expect(fake.popOuts).toHaveLength(1));
    await screen.findByText(/will not be restored after restart/);
  });

  it("workbench.popOut from the palette acts on the active tab", async () => {
    await withResourcesTab();
    runCommand("pop out");
    await waitFor(() => expect(fake.popOuts).toHaveLength(1));
    expect(fake.popOuts[0]).toMatchObject({ kind: "resources", target: "apps/v1/deployments" });
  });
});

describe("pop-out window (role popout; B12, windowing-panels §10.4)", () => {
  async function popout() {
    fake.view = view({ role: "popout" });
    fake.seeds.push(SEED);
    fake.intent = CLUSTER;
    render(<App />);
    await tabNamed(new RegExp(SEED_TITLE));
  }

  it("renders compact chrome: banner, one main strip, Re-dock - no sidebar, no bottom or right zone", async () => {
    await popout();
    expect(screen.getByTestId("cluster-banner").textContent).toContain(CLUSTER);
    expect(screen.getByTestId("zone-main")).toBeTruthy();
    for (const id of ["nav-sidebar", "nav-rail", "zone-bottom", "zone-right"]) expect(screen.queryByTestId(id), id).toBeNull();
    expect(screen.getByRole("button", { name: "Re-dock" })).toBeTruthy();
  });

  it("a primary window has the full chrome and no Re-dock button (control)", async () => {
    render(<App />);
    await bind();
    expect(screen.queryByTestId("nav-sidebar") ?? screen.queryByTestId("nav-rail")).not.toBeNull();
    expect(screen.getByTestId("zone-main")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Re-dock" })).toBeNull();
  });

  it("Re-dock sends exactly kind/namespace/target of the active tab", async () => {
    await popout();
    fireEvent.click(screen.getByRole("button", { name: "Re-dock" }));
    await waitFor(() => expect(fake.redocks).toHaveLength(1));
    expect(fake.redocks[0]).toEqual(SEED);
  });

  it("Re-dock without an owner window keeps the tab and shows the static message", async () => {
    const msg = "No window for this cluster is open to dock into. Open the cluster in a window first.";
    fake.redockImpl = async () => {
      throw { kind: "invalid", message: msg };
    };
    await popout();
    fireEvent.click(screen.getByRole("button", { name: "Re-dock" }));
    await screen.findByText(msg);
    expect(screen.getByRole("tab", { name: new RegExp(SEED_TITLE) })).toBeTruthy();
  });

  it("workbench.redock from the palette re-docks the active tab", async () => {
    await popout();
    runCommand("re-dock");
    await waitFor(() => expect(fake.redocks).toHaveLength(1));
  });

  it("a pop-out never saves (the owner window does), whatever changes", async () => {
    await popout();
    fireEvent.click(pinToggle(screen.getByRole("tab", { name: new RegExp(SEED_TITLE) })));
    await sleep(900);
    expect(fake.saves).toEqual([]);
  });
});

describe("palette commands", () => {
  it("Split Right / Split Down / Unsplit change the main area", async () => {
    render(<App />);
    await bind();
    runCommand("split right");
    await screen.findByRole("region", { name: "Main group 2" });
    expect(screen.getByRole("separator", { name: "Resize main groups" }).getAttribute("aria-orientation")).toBe("vertical");
    runCommand("split down");
    await waitFor(() => expect(screen.getByRole("separator", { name: "Resize main groups" }).getAttribute("aria-orientation")).toBe("horizontal"));
    runCommand("unsplit");
    await waitFor(() => expect(screen.queryByRole("separator", { name: "Resize main groups" })).toBeNull());
    expect(screen.queryByRole("region", { name: "Main group 2" })).toBeNull();
  });

  it("the tab menu 'Split right' moves that tab into the second group and focuses it", async () => {
    render(<App />);
    await bind();
    const tab = mainTabs()[0];
    const title = tab.getAttribute("title") ?? "";
    fireEvent.click(tabMenuItem(tab, "Split right"));
    const second = await screen.findByRole("region", { name: "Main group 2" });
    const moved = within(second).getByRole("tab", { name: new RegExp(title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) });
    expect(moved.getAttribute("aria-selected")).toBe("true");
  });

  it("Reload Layout re-reads the file and applies what it returns; a defaulted result shows the toast", async () => {
    fake.reloadView = view({ status: "defaulted", layout: wire({ tabs: [wireTab()] }), generation: 2 });
    render(<App />);
    await bind();
    runCommand("reload layout");
    await waitFor(() => expect(fake.reloads).toBe(1));
    await tabNamed(new RegExp(`^${SEED_TITLE} \\(pinned\\)$`));
    await screen.findByText(/could not be read, so the default layout is shown/);
  });

  it("Reset Layout asks first (focus on Cancel); Cancel resets nothing, Reset layout calls layoutReset once", async () => {
    render(<App />);
    await bind();
    runCommand("reset layout");
    const dialog = await screen.findByRole("dialog");
    expect(dialog.getAttribute("aria-modal")).toBe("true");
    expect(dialog.textContent).toContain(`Reset the saved layout for ${CLUSTER}?`);
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancel" }));
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(fake.resets).toBe(0);

    runCommand("reset layout");
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Reset layout" }));
    await waitFor(() => expect(fake.resets).toBe(1));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
