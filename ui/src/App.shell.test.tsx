/**
 * CS-18a acceptance tests — shell foundation wired in App
 * (openspec/changes/cs-18a-shell-foundation/design.md §"App wiring";
 * ui-shell §3/§4/§6.3/§7, UXR-1/UXR-14).
 *
 * `watchPods` is a controllable fake (same pattern as App.live.test.tsx);
 * `serverVersion` can be forced to fail; everything else runs in mock mode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = {
  args: WatchPodsArgs;
  onBatch: (b: WatchBatch) => void;
  id: string;
  unwatched: boolean;
  seq: number;
};

const fake = vi.hoisted(() => ({ subs: [] as unknown[], failVersion: false }));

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
    serverVersion: (...args: Parameters<typeof actual.serverVersion>) =>
      fake.failVersion
        ? Promise.reject({
            kind: "k8s",
            code: 0,
            reason: "timeout",
            hint: "no response from the API server within 10s — check VPN/proxy",
          })
        : actual.serverVersion(...args),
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
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas,
      status,
    }),
  );
}

function sync(sub: Sub, rows: PodRow[]) {
  emit(sub, [{ op: "resyncStart" }, ...rows.map(upsert), { op: "resyncDone" }], { state: "live" });
}

const POD = MOCK_PODS[1];

async function connectTo(name: string) {
  const before = subs().length;
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD]);
  await screen.findByText(POD.name);
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const tabsIn = (z: "main" | "bottom" | "right") => within(zone(z)).queryAllByRole("tab");
const tabNamed = (name: RegExp) => screen.getByRole("tab", { name });

function menuAction(tabTitle: string, item: string) {
  fireEvent.click(screen.getByRole("button", { name: `Tab actions for ${tabTitle}` }));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.failVersion = false;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — shell foundation (CS-18a)", () => {
  it("connecting opens one Pods tab pinned to the cluster + default namespace in the main zone", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const tabs = tabsIn("main");
    expect(tabs).toHaveLength(1);
    expect(tabs[0].textContent).toContain("Pods · checkout");
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(within(tabs[0]).queryByTestId("tab-context")).toBeNull();
    expect(within(zone("main")).getByTestId("pods-view")).toBeTruthy();
  });

  it("switching context keeps the old tab with its context label, marked stale (UXR-1)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await connectTo("kind-k8x-test");
    expect(subs()[0].unwatched).toBe(true);
    expect(last().args).toMatchObject({ clusterId: "kind-k8x-test", namespace: "default" });
    expect(tabsIn("main")).toHaveLength(2);
    const prod = tabNamed(/Pods · checkout/);
    expect(within(prod).getByTestId("tab-context").textContent).toBe("prod-eu-west");
    expect(within(prod).getByTestId("tab-stale")).toBeTruthy();
    const kind = tabNamed(/Pods · default/);
    expect(kind.getAttribute("aria-selected")).toBe("true");
    expect(within(kind).queryByTestId("tab-context")).toBeNull();
    expect(screen.getAllByTestId("pods-view")).toHaveLength(1);
  });

  it("a stale tab shows the pinned ≠ window label and can switch the window back without a new tab", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await connectTo("kind-k8x-test");
    fireEvent.click(tabNamed(/Pods · checkout/));
    const stale = await screen.findByTestId("stale-tab");
    expect(stale.textContent).toContain("stale — pinned prod-eu-west ≠ window kind-k8x-test");
    expect(screen.queryByTestId("pods-view")).toBeNull();
    expect(subs()[1].unwatched).toBe(true);

    fireEvent.click(within(stale).getByTestId("switch-window-context"));
    await waitFor(() => expect(subs()).toHaveLength(3));
    expect(last().args).toMatchObject({ clusterId: "prod-eu-west", namespace: "checkout" });
    sync(last(), [POD]);
    await screen.findByTestId("pods-view");
    expect(tabsIn("main")).toHaveLength(2);
    expect(tabNamed(/Pods · checkout/).getAttribute("aria-selected")).toBe("true");
    expect(within(tabNamed(/Pods · checkout/)).queryByTestId("tab-context")).toBeNull();
    expect(within(tabNamed(/Pods · default/)).getByTestId("tab-context").textContent).toBe("kind-k8x-test");
  });

  it("Alt+← / Alt+→ walk tab history and always prevent webview navigation (UXR-14)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await connectTo("kind-k8x-test");
    expect(fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true })).toBe(false);
    await waitFor(() => expect(tabNamed(/Pods · checkout/).getAttribute("aria-selected")).toBe("true"));
    expect(fireEvent.keyDown(window, { key: "ArrowRight", altKey: true })).toBe(false);
    await waitFor(() => expect(tabNamed(/Pods · default/).getAttribute("aria-selected")).toBe("true"));
    // End of history: nothing to do, but the webview must still not navigate.
    expect(fireEvent.keyDown(window, { key: "ArrowRight", altKey: true })).toBe(false);
  });

  it("Move to Bottom panel moves the live view without resubscribing", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    menuAction("Pods · checkout", "Move to Bottom panel");
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(1));
    expect(tabsIn("main")).toHaveLength(0);
    expect(within(zone("bottom")).getByTestId("pods-view")).toBeTruthy();
    expect(within(zone("main")).getByTestId("empty-main")).toBeTruthy();
    expect(subs()).toHaveLength(1);
    expect(subs()[0].unwatched).toBe(false);
  });

  it("Ctrl+J hides/shows the bottom panel; a hidden view stops watching, showing it resubscribes", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    menuAction("Pods · checkout", "Move to Bottom panel");
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(1));
    expect(fireEvent.keyDown(window, { key: "j", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(screen.queryByTestId("zone-bottom")).toBeNull());
    expect(subs()[0].unwatched).toBe(true);
    expect(fireEvent.keyDown(window, { key: "j", ctrlKey: true })).toBe(false);
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(last().args).toEqual(subs()[0].args);
    expect(screen.getByTestId("zone-bottom")).toBeTruthy();
  });

  it("Ctrl+Shift+Y hides/shows the right sidebar", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    menuAction("Pods · checkout", "Move to Right sidebar");
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    expect(fireEvent.keyDown(window, { key: "Y", ctrlKey: true, shiftKey: true })).toBe(false);
    await waitFor(() => expect(screen.queryByTestId("zone-right")).toBeNull());
    expect(fireEvent.keyDown(window, { key: "Y", ctrlKey: true, shiftKey: true })).toBe(false);
    await waitFor(() => expect(screen.getByTestId("zone-right")).toBeTruthy());
  });

  it("only one same-cluster Pods tab is live; the other shows paused and can resume (R5)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    menuAction("Pods · checkout", "Move to Bottom panel");
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(1));
    fireEvent.click(within(within(zone("main")).getByTestId("empty-main")).getByTestId("open-pods"));
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(subs()[0].unwatched).toBe(true);
    expect(last().args).toEqual(subs()[0].args);
    sync(last(), [POD]);
    expect(tabsIn("main")).toHaveLength(1);
    expect(within(zone("main")).getByTestId("pods-view")).toBeTruthy();
    const paused = within(zone("bottom")).getByTestId("tab-paused");
    expect(screen.getAllByTestId("pods-view")).toHaveLength(1);

    fireEvent.click(within(paused).getByTestId("resume-tab"));
    await waitFor(() => expect(subs()).toHaveLength(3));
    expect(subs()[1].unwatched).toBe(true);
    sync(last(), [POD]);
    await waitFor(() => expect(within(zone("bottom")).getByTestId("pods-view")).toBeTruthy());
    expect(within(zone("main")).getByTestId("tab-paused")).toBeTruthy();
    expect(screen.getAllByTestId("pods-view")).toHaveLength(1);
  });

  it("Close tab on a stale tab closes only that tab", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await connectTo("kind-k8x-test");
    fireEvent.click(tabNamed(/Pods · checkout/));
    const stale = await screen.findByTestId("stale-tab");
    fireEvent.click(within(stale).getByTestId("close-stale-tab"));
    await waitFor(() => expect(tabsIn("main")).toHaveLength(1));
    expect(tabsIn("main")[0].textContent).toContain("Pods · default");
  });

  it("Close all closes unpinned tabs, stops the live subscription and offers to reopen Pods", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await connectTo("kind-k8x-test");
    menuAction("Pods · default", "Close all");
    await waitFor(() => expect(tabsIn("main")).toHaveLength(0));
    expect(last().unwatched).toBe(true);
    const empty = within(zone("main")).getByTestId("empty-main");
    fireEvent.click(within(empty).getByTestId("open-pods"));
    await waitFor(() => expect(subs()).toHaveLength(3));
    expect(last().args).toMatchObject({ clusterId: "kind-k8x-test", namespace: "default" });
    expect(tabsIn("main")).toHaveLength(1);
  });

  it("pinned tabs survive Close all and keep their subscription", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    menuAction("Pods · checkout", "Pin");
    await waitFor(() => expect(within(tabNamed(/Pods · checkout/)).getByTestId("tab-pinned")).toBeTruthy());
    menuAction("Pods · checkout", "Close all");
    expect(tabsIn("main")).toHaveLength(1);
    expect(subs()[0].unwatched).toBe(false);
  });

  it("closing the live tab with its close button stops the subscription", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.click(screen.getByRole("button", { name: "Close Pods · checkout" }));
    await waitFor(() => expect(tabsIn("main")).toHaveLength(0));
    expect(subs()[0].unwatched).toBe(true);
    expect(screen.queryByTestId("pods-view")).toBeNull();
  });

  it("the banner shows the server version of the window's cluster", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    const banner = screen.getByTestId("banner-pill");
    await waitFor(() => expect(within(banner).getByTestId("banner-version").textContent).toBe("v1.33.2"));
    await connectTo("kind-k8x-test");
    await waitFor(() =>
      expect(within(screen.getByTestId("banner-pill")).getByTestId("banner-version").textContent).toBe(
        "v1.33.12",
      ),
    );
  });

  it("a version failure shows a dash with the sanitized reason; the banner stays connected", async () => {
    fake.failVersion = true;
    render(<App />);
    await connectTo("prod-eu-west");
    const banner = screen.getByTestId("banner-pill");
    await waitFor(() => expect(within(banner).getByTestId("banner-version").textContent).toBe("—"));
    const version = within(banner).getByTestId("banner-version");
    expect(version.getAttribute("title")).toContain("no response from the API server");
    expect(version.getAttribute("aria-label")).toContain("Server version unavailable");
    expect(banner.textContent).toContain("connected");
  });
});
