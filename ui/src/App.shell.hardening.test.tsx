/**
 * CS-18a security-review hardening (App wiring):
 * - M1: rapid liveId flips must never stack concurrent `watchPods` calls
 *   (the Rust side caps 8 watches per cluster — the live tab would be refused);
 * - L3: a `watchPods` that resolves after unmount must be unwatched;
 * - L4: the banner never shows another cluster's version (late result or
 *   stale state on context switch).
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
  resolved: boolean;
  seq: number;
};

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  hold: false,
  pending: [] as Array<() => void>,
  holdVersion: new Map<string, (v: { gitVersion: string }) => void>(),
  holdVersionFor: null as string | null,
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = {
        args,
        onBatch,
        id: `w-${fake.subs.length + 1}`,
        unwatched: false,
        resolved: false,
        seq: 0,
      };
      fake.subs.push(sub);
      const handle = {
        subscriptionId: sub.id,
        unwatch: async () => {
          sub.unwatched = true;
        },
      };
      if (!fake.hold) {
        sub.resolved = true;
        return Promise.resolve(handle);
      }
      return new Promise((resolve) => {
        fake.pending.push(() => {
          sub.resolved = true;
          resolve(handle);
        });
      });
    },
    serverVersion: (clusterId: string) => {
      if (fake.holdVersionFor === clusterId) {
        return new Promise<{ gitVersion: string }>((resolve) => {
          fake.holdVersion.set(clusterId, resolve);
        });
      }
      return actual.serverVersion(clusterId);
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const unresolved = () => subs().filter((s) => !s.resolved).length;
const liveSubs = () => subs().filter((s) => !s.unwatched);

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
}

function sync(sub: Sub, rows: PodRow[], status: WatchStatus = { state: "live" }) {
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas: [{ op: "resyncStart" }, ...rows.map(upsert), { op: "resyncDone" }],
      status,
    }),
  );
}

const POD = MOCK_PODS[1];

async function flush() {
  await act(async () => {
    await Promise.resolve();
  });
}

async function connectTo(name: string) {
  const before = subs().length;
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD]);
  await screen.findByText(POD.name);
}

async function releaseAll() {
  for (let i = 0; i < 50 && fake.pending.length > 0; i += 1) {
    const next = fake.pending.shift();
    next?.();
    await flush();
    await flush();
  }
}

function menuAction(tabTitle: string, item: string) {
  fireEvent.click(screen.getByRole("button", { name: `Tab actions for ${tabTitle}` }));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
}

const ctrlJ = () => fireEvent.keyDown(window, { key: "j", ctrlKey: true });

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.hold = false;
  fake.pending.length = 0;
  fake.holdVersion.clear();
  fake.holdVersionFor = null;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — CS-18a hardening", () => {
  it("rapid hide/show of the live zone never stacks concurrent watchPods calls (M1)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    menuAction("Pods · checkout", "Move to Bottom panel");
    expect(screen.getByTestId("zone-bottom")).toBeTruthy();

    fake.hold = true;
    for (let i = 0; i < 10; i += 1) {
      ctrlJ(); // hide → liveId null → stop
      await flush();
      ctrlJ(); // show → liveId back → subscribe
      await flush();
      expect(unresolved()).toBeLessThanOrEqual(1);
    }
    await releaseAll();

    await waitFor(() => expect(liveSubs()).toHaveLength(1));
    expect(liveSubs()[0]).toBe(last());
    sync(last(), [POD]);
    expect(within(screen.getByTestId("zone-bottom")).getByTestId("pods-view")).toBeTruthy();
  });

  it("a watchPods that resolves after unmount is unwatched (L3)", async () => {
    const view = render(<App />);
    await connectTo("prod-eu-west");
    menuAction("Pods · checkout", "Move to Bottom panel");
    fake.hold = true;
    ctrlJ();
    await flush();
    ctrlJ();
    await flush();
    const inFlight = last();
    expect(inFlight.resolved).toBe(false);

    view.unmount();
    await releaseAll();
    await waitFor(() => expect(inFlight.unwatched).toBe(true));
    expect(liveSubs()).toHaveLength(0);
  });

  it("a late version result of the previous cluster never overwrites the banner (L4)", async () => {
    fake.holdVersionFor = "prod-eu-west";
    render(<App />);
    await connectTo("prod-eu-west");
    expect(screen.getByTestId("banner-version").textContent).toBe("v…");

    fake.holdVersionFor = null;
    await connectTo("kind-k8x-test");
    await waitFor(() => expect(screen.getByTestId("banner-version").textContent).toBe("v1.33.12"));

    await act(async () => {
      fake.holdVersion.get("prod-eu-west")?.({ gitVersion: "v1.33.2" });
      await Promise.resolve();
    });
    expect(screen.getByTestId("banner-version").textContent).toBe("v1.33.12");
  });

  it("switching cluster never shows the previous cluster's version while the new one loads (L4)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await waitFor(() => expect(screen.getByTestId("banner-version").textContent).toBe("v1.33.2"));

    fake.holdVersionFor = "kind-k8x-test";
    await connectTo("kind-k8x-test");
    expect(screen.getByTestId("banner-version").textContent).toBe("v…");
  });
});
