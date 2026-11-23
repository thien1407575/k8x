/**
 * CS-H3 slice H3-2 acceptance (findings H3-11, H3-12, H3-13, H3-15) on the
 * App.layout.fix.test.tsx harness (layoutIpc/windowIpc mocked, fixture mode,
 * real timers — the debounce is 500 ms). `layoutSave` / `layoutGet` are
 * controllable (deferred / rejecting) and `connect` is wrapped to log call
 * order. Planner-owned — READ-ONLY for implementers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";

type Obj = Record<string, unknown>;

const fake = vi.hoisted(() => ({
  view: null as unknown,
  gets: 0,
  getFails: false,
  saves: [] as unknown[],
  /** "ok" resolves at once; "defer" parks each save on a gate; "reject-once" rejects the first save. */
  saveMode: "ok" as "ok" | "defer" | "reject-once",
  gates: [] as Array<{ resolve: () => void; reject: () => void }>,
  log: [] as string[],
}));

vi.mock("./lib/layout/layoutIpc", () => ({
  layoutGet: async () => {
    fake.gets += 1;
    if (fake.getFails) throw { kind: "internal", message: "secret-path C:/leak/layout.json" };
    return fake.view;
  },
  layoutReload: async () => fake.view,
  layoutReset: async () => fake.view,
  layoutSave: (layout: unknown) => {
    fake.saves.push(layout);
    fake.log.push("save");
    if (fake.saveMode === "defer") {
      return new Promise((resolve, reject) => {
        fake.gates.push({
          resolve: () => resolve({ saved: true, reason: null }),
          reject: () => reject({ kind: "io", message: "disk" }),
        });
      });
    }
    if (fake.saveMode === "reject-once" && fake.saves.length === 1) return Promise.reject({ kind: "io", message: "disk" });
    return Promise.resolve({ saved: true, reason: null });
  },
  layoutPopOut: async () => undefined,
  layoutRedock: async () => undefined,
  layoutTakeSeed: async () => null,
  onLayoutSeed: async () => () => undefined,
}));

vi.mock("./lib/window/windowIpc", () => ({
  openWindow: async () => ({ focusedExisting: false }),
  takeWindowIntent: async () => null,
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async () => ({ subscriptionId: "w-1", unwatch: async () => undefined }),
    connect: (...args: Parameters<typeof actual.connect>) => {
      fake.log.push(`connect:${args[0]}`);
      return actual.connect(...args);
    },
  };
});

vi.mock("./components/terminal/TerminalView", () => {
  const Stub = () => <section data-testid="terminal-view" aria-label="Terminal" />;
  return { TerminalView: Stub, default: Stub };
});

const CLUSTER = "prod-eu-west";
const OTHER = "kind-k8x-test";
const view = (over: Obj = {}) => ({ role: "primary", status: "ok", layout: null, dropped: 0, generation: 1, ...over });
const sleep = (ms: number) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));
const mainTabs = () => within(screen.getByTestId("zone-main")).queryAllByRole("tab");
const pinToggle = (tab: HTMLElement) => within(tab.parentElement as HTMLElement).getByTestId("tab-pin-toggle");
const togglePin = () => fireEvent.click(pinToggle(mainTabs()[0]));

async function bindTo(name: string, minGets: number) {
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(screen.getByTestId("cluster-banner").textContent).toContain(name));
  await waitFor(() => expect(fake.gets).toBeGreaterThanOrEqual(minGets));
}
async function bindFirst() {
  await bindTo(CLUSTER, 1);
  await waitFor(() => expect(mainTabs().length).toBeGreaterThan(0));
  await sleep(50); // let the load settle so the baseline is set
}

const SAVE_FAILED = "Could not save the layout. It will be tried again after your next change.";
const LOAD_FAILED =
  "The saved layout could not be loaded. Changes to the layout will not be saved until you run Reload layout.";

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.view = view();
  fake.gets = 0;
  fake.getFails = false;
  fake.saves.length = 0;
  fake.saveMode = "ok";
  fake.gates.length = 0;
  fake.log.length = 0;
});

describe("H3-11: connectAnd settles a pending layout save before connecting", () => {
  it("awaits the deferred save; connect only starts after it resolves", async () => {
    fake.saveMode = "defer";
    render(<App />);
    await bindFirst();
    togglePin(); // schedules a save at +500 ms
    await sleep(100);
    expect(fake.saves).toHaveLength(0);
    fake.log.length = 0;
    fireEvent.change(screen.getByTestId("context-picker"), { target: { value: OTHER } });
    await waitFor(() => expect(fake.saves).toHaveLength(1)); // flushed by the rebind, not by the debounce
    await sleep(100);
    expect(fake.log).toEqual(["save"]); // connect has NOT started while the save is pending
    await act(async () => fake.gates[0].resolve());
    await waitFor(() => expect(fake.log).toEqual(["save", `connect:${OTHER}`]));
  });

  it("a rejected save still lets connect proceed, with the saveFailed toast", async () => {
    fake.saveMode = "defer";
    render(<App />);
    await bindFirst();
    togglePin();
    await sleep(100);
    fake.log.length = 0;
    fireEvent.change(screen.getByTestId("context-picker"), { target: { value: OTHER } });
    await waitFor(() => expect(fake.saves).toHaveLength(1));
    // The new binding's own load may replace the toast later, so record that it appeared.
    let sawToast = false;
    const observer = new MutationObserver(() => {
      if (document.body.textContent?.includes(SAVE_FAILED)) sawToast = true;
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    await act(async () => fake.gates[0].reject());
    await waitFor(() => expect(fake.log).toEqual(["save", `connect:${OTHER}`]));
    await sleep(50);
    observer.disconnect();
    expect(sawToast).toBe(true);
  });
});

describe("H3-12: a failed layout load shows one toast with one Reload layout button", () => {
  it("layoutGet rejection -> exact static text, a single Reload layout button, cause never shown", async () => {
    fake.getFails = true;
    render(<App />);
    await bindTo(CLUSTER, 2);
    const toast = await screen.findByTestId("layout-toast");
    expect(toast.textContent).toContain(LOAD_FAILED);
    expect(toast.textContent).not.toContain("leak");
    expect(toast.getAttribute("role")).toBe("status");
    const buttons = within(toast).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Reload layout"]);
    expect(screen.getAllByTestId("layout-toast")).toHaveLength(1);
  });
});

describe("H3-13: a rejected save restores the previous baseline", () => {
  it("re-making the failed change saves again (the optimistic baseline is reverted)", async () => {
    fake.saveMode = "reject-once";
    render(<App />);
    await bindFirst();
    togglePin(); // W1: pinned
    await waitFor(() => expect(fake.saves).toHaveLength(1), { timeout: 2000 });
    await waitFor(() => expect(screen.getByTestId("layout-toast").textContent).toContain(SAVE_FAILED));
    togglePin(); // back to the persisted state
    togglePin(); // W1 again: differs from the (restored) persisted baseline
    await waitFor(() => expect(fake.saves).toHaveLength(2), { timeout: 2000 });
    expect(fake.saves[1]).toEqual(fake.saves[0]);
  });
});

describe("H3-15: App.tsx holds no NUL byte", () => {
  it("the source file read as bytes contains no 0x00", () => {
    const bytes = readFileSync(join(__dirname, "App.tsx"));
    expect(bytes.indexOf(0)).toBe(-1);
  });
});
