/**
 * CS-23-4 acceptance - per-window cluster binding in the shell (design.md 23-4,
 * ui-ux.md, feature.md B1-B13). Planner-owned, READ-ONLY for implementers.
 *
 * Frozen test ids (OQ-23-4-3): `cluster-banner` (text = bound context name or
 * "No cluster"), `new-window-button` (aria-label "New window"), `window-error`
 * (role="alert", static text). IPC goes ONLY through `lib/window/windowIpc`
 * (mocked here); `connect` is spied through `lib/api`; settings are faked.
 * Fixture mode otherwise (as App.settings.test.tsx).
 */
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { ClusterSwitchPolicy } from "./lib/bindings";
import type { SettingsPatch, SettingsSnapshot } from "./lib/settings/settings";

const fake = vi.hoisted(() => ({
  opens: [] as Array<string | null>,
  intents: 0,
  intent: null as string | null,
  openImpl: null as null | ((c: string | null) => Promise<{ focusedExisting: boolean }>),
  connects: [] as string[],
  sets: [] as unknown[],
  policy: "newWindow" as string,
}));

vi.mock("./lib/window/windowIpc", () => ({
  openWindow: async (cluster: string | null) => {
    fake.opens.push(cluster);
    return fake.openImpl ? fake.openImpl(cluster) : { focusedExisting: false };
  },
  takeWindowIntent: async () => {
    fake.intents += 1;
    const v = fake.intent;
    fake.intent = null; // one-shot, like Rust
    return v;
  },
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    connect: async (...args: Parameters<typeof actual.connect>) => {
      fake.connects.push(args[0] as string);
      return actual.connect(...args);
    },
    watchPods: async () => ({ subscriptionId: "w-1", unwatch: async () => undefined }),
  };
});

vi.mock("./lib/settings/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/settings/settings")>();
  const snap = (): SettingsSnapshot => ({
    values: {
      workbenchTheme: "auto",
      tableDensity: "compact",
      confirmTypedDelete: true,
      windowOnClusterSwitch: fake.policy as ClusterSwitchPolicy,
      workbenchGroupColors: {},
      // CS-26-0b integrity-ack: 3 new booleans (spread: type-checks before and after `just gen-types`).
      ...{ workbenchSideBarPinned: true, workbenchPanelPinned: true, workbenchAuxBarPinned: true, terminalWindowsShell: "powershell" as const, inspectorPodLayout: "sections" as const, inspectorRememberCollapsed: true, inspectorWidth: 400, inspectorServiceEndpoints: true, inspectorSectionShortcuts: false, inspectorPodRawJson: false, inspectorKeepDeletedSnapshot: true, tableSortCycle: "threeState" as const, tableConfirmTypeThreshold: 10, tableHiddenRowsOnFilter: "unselect" as const, tableRowMenuHover: "hover" as const },
    },
    modified: [],
    warnings: [],
    writable: true,
  });
  return {
    ...actual,
    getSettings: async () => snap(),
    setSettings: async (patch: SettingsPatch) => {
      fake.sets.push(patch);
      if (patch.windowOnClusterSwitch != null) fake.policy = patch.windowOnClusterSwitch;
      return snap();
    },
    onSettingsChanged: async () => () => undefined,
  };
});

const banner = () => screen.getByTestId("cluster-banner");
const picker = async () => (await screen.findByTestId("context-picker")) as HTMLSelectElement;
const pick = async (name: string) => fireEvent.change(await picker(), { target: { value: name } });
const winKey = (key: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(window, { key, ...mods });

async function bindTo(name: string) {
  await pick(name);
  await waitFor(() => expect(banner().textContent).toContain(name));
}

beforeEach(() => {
  fake.opens.length = 0;
  fake.intents = 0;
  fake.intent = null;
  fake.openImpl = null;
  fake.connects.length = 0;
  fake.sets.length = 0;
  fake.policy = "newWindow";
});

describe("cluster banner + window intent (B1, B6, B9, OQ-2)", () => {
  it("an unbound window shows the 'No cluster' pill (no banner) and the ContextPicker as the call to action", async () => {
    render(<App />);
    await picker();
    expect(screen.queryByTestId("cluster-banner")).toBeNull();
    expect(screen.getByTestId("banner-pill").textContent).toContain("No cluster");
  });

  it("asks Rust for the window intent exactly once on mount, even under StrictMode double effects", async () => {
    render(
      <StrictMode>
        <App />
      </StrictMode>,
    );
    await picker();
    await waitFor(() => expect(fake.intents).toBe(1));
    await act(async () => undefined);
    expect(fake.intents).toBe(1);
  });

  it("an intent cluster is connected in place without any picker interaction, and the banner shows it", async () => {
    fake.intent = "prod-eu-west";
    render(<App />);
    await waitFor(() => expect(banner().textContent).toContain("prod-eu-west"));
    expect(fake.connects).toEqual(["prod-eu-west"]);
    expect(fake.opens).toEqual([]);
  });

  it("no intent: nothing is connected on mount", async () => {
    render(<App />);
    await picker();
    await act(async () => undefined);
    expect(fake.connects).toEqual([]);
  });

  it("the banner renders the context name as text only (never markup)", async () => {
    fake.intent = "kind-k8x-test";
    render(<App />);
    await waitFor(() => expect(banner().textContent).toContain("kind-k8x-test"));
    expect(banner().querySelector("script,img,iframe")).toBeNull();
  });
});

describe("opening another cluster (newWindow policy, default) (B1-B3, B12, B13)", () => {
  it("an unbound window connects in place - window_open is NOT called (OQ-6)", async () => {
    render(<App />);
    await bindTo("prod-eu-west");
    expect(fake.opens).toEqual([]);
    expect(fake.connects).toEqual(["prod-eu-west"]);
  });

  it("a bound window picking another cluster calls window_open(target); this window stays bound and does not connect", async () => {
    render(<App />);
    await bindTo("prod-eu-west");
    await pick("kind-k8x-test");
    await waitFor(() => expect(fake.opens).toEqual(["kind-k8x-test"]));
    expect(banner().textContent).toContain("prod-eu-west");
    expect(banner().textContent).not.toContain("kind-k8x-test");
    expect((await picker()).value).toBe("prod-eu-west");
    expect(fake.connects).toEqual(["prod-eu-west"]);
    expect(screen.queryByTestId("window-error")).toBeNull();
  });

  it("focusedExisting:true is silent - no error, no change (B12)", async () => {
    fake.openImpl = async () => ({ focusedExisting: true });
    render(<App />);
    await bindTo("prod-eu-west");
    await pick("kind-k8x-test");
    await waitFor(() => expect(fake.opens).toHaveLength(1));
    await act(async () => undefined);
    expect(screen.queryByTestId("window-error")).toBeNull();
    expect(banner().textContent).toContain("prod-eu-west");
  });

  it("a window_open failure (cap, B13) shows the static message once and leaves the window bound", async () => {
    const msg = "Window limit reached (16). Close a window to open another.";
    fake.openImpl = async () => {
      throw { kind: "invalid", message: msg };
    };
    render(<App />);
    await bindTo("prod-eu-west");
    await pick("kind-k8x-test");
    const alert = await screen.findByTestId("window-error");
    expect(alert.getAttribute("role")).toBe("alert");
    expect(alert.textContent).toContain(msg);
    expect(banner().textContent).toContain("prod-eu-west");
    expect(fake.connects).toEqual(["prod-eu-west"]);
  });

  it("an unexpected rejection shows static text and never echoes the cluster name", async () => {
    fake.openImpl = async () => {
      throw new Error("boom kind-k8x-test secret-token");
    };
    render(<App />);
    await bindTo("prod-eu-west");
    await pick("kind-k8x-test");
    const alert = await screen.findByTestId("window-error");
    expect(alert.textContent).not.toContain("kind-k8x-test");
    expect(alert.textContent).not.toContain("secret-token");
  });

  it("LOW-2 UI guard: a second pick of the same target while window_open is pending does not open a second window", async () => {
    let release: (v: { focusedExisting: boolean }) => void = () => undefined;
    fake.openImpl = () => new Promise((resolve) => (release = resolve));
    render(<App />);
    await bindTo("prod-eu-west");
    await pick("kind-k8x-test");
    await waitFor(() => expect(fake.opens).toHaveLength(1));
    await pick("kind-k8x-test");
    await act(async () => undefined);
    expect(fake.opens).toHaveLength(1);
    await act(async () => release({ focusedExisting: false }));
    // pending state cleared: a later pick opens again
    await pick("kind-k8x-test");
    await waitFor(() => expect(fake.opens).toHaveLength(2));
  });
});

describe("keepTabs policy (B4/B5)", () => {
  it("a bound window rebinds in place: banner switches, window_open is NOT called, old tab becomes stale", async () => {
    fake.policy = "keepTabs";
    render(<App />);
    await bindTo("prod-eu-west");
    await pick("kind-k8x-test");
    await waitFor(() => expect(banner().textContent).toContain("kind-k8x-test"));
    expect(banner().textContent).not.toContain("prod-eu-west");
    expect(fake.opens).toEqual([]);
    expect(fake.connects).toEqual(["prod-eu-west", "kind-k8x-test"]);
    // the old cluster's tab is kept and shown as stale (UXR-1, existing presentation)
    const tabs = screen.getAllByRole("tab");
    expect(tabs.length).toBeGreaterThanOrEqual(2);
    const old = tabs.find((t) => (t.textContent ?? "").includes("prod-eu-west") || t.getAttribute("title")?.includes("prod-eu-west"));
    expect(old).toBeDefined();
    fireEvent.click(old as HTMLElement);
    expect(await screen.findByTestId("stale-tab")).toBeTruthy();
  });
});

describe("New window button + command (B7)", () => {
  it("is a labelled <button> in the titlebar, BEFORE the ContextPicker in DOM order; click -> window_open(null)", async () => {
    render(<App />);
    const p = await picker();
    const btn = screen.getByTestId("new-window-button");
    expect(btn.tagName).toBe("BUTTON");
    expect(btn.getAttribute("aria-label")).toBe("New window");
    expect(screen.getByTestId("titlebar").contains(btn)).toBe(true);
    expect(btn.compareDocumentPosition(p) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(btn);
    await waitFor(() => expect(fake.opens).toEqual([null]));
    expect(fake.connects).toEqual([]);
  });

  it("Ctrl+Shift+N opens an empty window (null) - also with no cluster connected", async () => {
    render(<App />);
    await picker();
    winKey("N", { ctrlKey: true, shiftKey: true });
    await waitFor(() => expect(fake.opens).toEqual([null]));
  });

  it("Ctrl+Shift+N is NOT handled while a terminal has focus (readline passthrough)", async () => {
    render(<App />);
    await picker();
    const host = document.createElement("div");
    host.className = "xterm";
    const ta = document.createElement("textarea");
    host.appendChild(ta);
    document.body.appendChild(host);
    ta.focus();
    fireEvent.keyDown(ta, { key: "N", ctrlKey: true, shiftKey: true });
    await act(async () => undefined);
    expect(fake.opens).toEqual([]);
    host.remove();
  });
});

describe("Settings row (feature B8, ui-ux 2.3)", () => {
  it("shows 'On cluster switch' with the two ruled options and writes windowOnClusterSwitch", async () => {
    render(<App />);
    await picker();
    winKey(",", { ctrlKey: true });
    const select = (await screen.findByLabelText("On cluster switch")) as HTMLSelectElement;
    expect(select.tagName).toBe("SELECT");
    expect(select.value).toBe("newWindow");
    const options = Array.from(select.options).map((o) => [o.value, o.textContent]);
    expect(options).toEqual([
      ["newWindow", "Open in a new window"],
      ["keepTabs", "Switch this window, keep tabs"],
    ]);
    fireEvent.change(select, { target: { value: "keepTabs" } });
    await waitFor(() => expect(fake.sets).toContainEqual({ windowOnClusterSwitch: "keepTabs" }));
  });
});
