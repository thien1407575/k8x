/**
 * CS-41 (slice 41-2) implementer-owned App tests — prefetch of pod Inspector
 * data for the first rows of the live pods list
 * (openspec/changes/cs-41-inspector-prefetch/{design.md §4, tasks.md}).
 *
 * `watchPods` and `describePod` are controllable fakes: every describe call
 * stays pending until the test settles it, so in-flight counts are observable.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type Call = { key: string; namespace: string; name: string; settle: () => void };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  calls: [] as unknown[],
  inFlight: 0,
  maxInFlight: 0,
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
    describePod: (clusterId: string, namespace: string, pod: string): Promise<PodDescribe> =>
      new Promise<PodDescribe>((resolve) => {
        fake.inFlight += 1;
        fake.maxInFlight = Math.max(fake.maxInFlight, fake.inFlight);
        const call: Call = {
          key: `${clusterId}:${namespace}:${pod}`,
          namespace,
          name: pod,
          settle: () => {
            fake.inFlight -= 1;
            resolve({
              ...structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]),
              name: pod,
              namespace,
            });
          },
        };
        fake.calls.push(call);
      }),
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];
const calls = () => fake.calls as Call[];
const settled = new Set<Call>();

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({
        op: "upsert",
        uid: `uid-${r.namespace}-${r.name}`,
        resourceVersion: "1",
        createdAt: null,
        row: r,
      }),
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

const podsIn = (namespace: string, n: number, prefix = "p"): PodRow[] =>
  Array.from({ length: n }, (_, i) => ({
    ...MOCK_PODS[1],
    namespace,
    name: `${prefix}-${String(i).padStart(2, "0")}`,
  }));

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const grid = () => within(zone("main")).getByTestId("pods-scroll");
const displayedNames = () =>
  screen.getAllByTestId(/^pod-row-/).map((el) => (el.getAttribute("data-testid") ?? "").replace("pod-row-", ""));

/** Settle every pending describe call (and any that start as slots free up). */
async function settleAll() {
  for (let i = 0; i < 12; i += 1) {
    const pending = calls().filter((c) => !settled.has(c));
    if (pending.length === 0) break;
    await act(async () => {
      for (const c of pending) {
        settled.add(c);
        c.settle();
      }
      await Promise.resolve();
    });
  }
}

async function connectAndList(rows: PodRow[]) {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(lastSub(), rows);
  await screen.findByText(rows[0].name);
}

function openPodByKeyboard(name: string) {
  grid().focus();
  for (let i = 0; i < 40; i += 1) {
    if (screen.getByTestId(`pod-row-${name}`).getAttribute("aria-selected") === "true") break;
    fireEvent.keyDown(grid(), { key: "ArrowDown" });
  }
  fireEvent.keyDown(grid(), { key: "Enter" });
}

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.calls.length = 0;
  fake.inFlight = 0;
  fake.maxInFlight = 0;
  settled.clear();
});

describe("App — Inspector prefetch (CS-41)", () => {
  it("(a) prefetches exactly the first 20 rows in display order, at most 4 at a time", async () => {
    await connectAndList(podsIn("checkout", 25));
    const expected = displayedNames().slice(0, 20);
    await waitFor(() => expect(calls().length).toBe(4));
    await settleAll();
    expect(calls().map((c) => c.name)).toEqual(expected);
    expect(fake.maxInFlight).toBeLessThanOrEqual(4);
  });

  it("(b) a watcher batch that updates rows adds no describe call", async () => {
    const rows = podsIn("checkout", 25);
    await connectAndList(rows);
    await settleAll();
    expect(calls().length).toBe(20);
    sync(
      lastSub(),
      rows.map((r) => ({ ...r, restarts: 7 })),
    );
    await settleAll();
    expect(calls().length).toBe(20);
  });

  it("(c) opening a prefetched pod shows content at once and makes exactly one revalidation call", async () => {
    await connectAndList(podsIn("checkout", 25));
    await settleAll();
    const before = calls().length;
    const first = displayedNames()[0];
    openPodByKeyboard(first);
    await waitFor(() => expect(screen.getByTestId("inspector-fetched")).toBeTruthy());
    expect(screen.queryByTestId("inspector-skeleton")).toBeNull();
    expect(calls().length).toBe(before + 1);
    expect(calls()[before].name).toBe(first);
    await settleAll();
    expect(calls().length).toBe(before + 1);
  });

  it("(d) opening a pod whose prefetch is still in flight makes no duplicate call", async () => {
    await connectAndList(podsIn("checkout", 25));
    await waitFor(() => expect(calls().length).toBe(4));
    const first = displayedNames()[0];
    openPodByKeyboard(first);
    await waitFor(() => expect(screen.getByTestId("inspector-skeleton")).toBeTruthy());
    expect(calls().filter((c) => c.name === first)).toHaveLength(1);
    await settleAll();
    expect(calls().filter((c) => c.name === first)).toHaveLength(1);
    await waitFor(() => expect(screen.getByTestId("inspector-fetched")).toBeTruthy());
  });

  it("(e) a multi-namespace subset view makes no prefetch call", async () => {
    render(<App />);
    fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
    await waitFor(() => expect(subs().length).toBe(1));
    const input = screen.getByTestId("filter-input");
    fireEvent.change(input, { target: { value: "-n web,api" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(subs().length).toBe(3));
    const web = subs().find((s) => s.args.namespace === "web");
    const api = subs().find((s) => s.args.namespace === "api");
    if (web === undefined || api === undefined) throw new Error("missing subset watches");
    sync(web, podsIn("web", 5, "w"));
    sync(api, podsIn("api", 5, "a"));
    await screen.findByText("w-00");
    await settleAll();
    expect(calls()).toHaveLength(0);
  });

  it("(f) switching namespace stops the old queue", async () => {
    await connectAndList(podsIn("checkout", 25));
    await waitFor(() => expect(calls().length).toBe(4));
    const titlebar = screen.getByTestId("titlebar");
    fireEvent.click(within(titlebar).getByTestId("ns-picker-trigger"));
    fireEvent.click(screen.getByTestId("ns-picker-option-checkout")); // uncheck the pin
    fireEvent.change(screen.getByTestId("ns-picker-manual"), { target: { value: "payments" } });
    fireEvent.click(screen.getByTestId("ns-picker-add"));
    fireEvent.click(screen.getByTestId("ns-picker-apply"));
    await waitFor(() => expect(lastSub().args.namespace).toBe("payments"));
    sync(lastSub(), podsIn("payments", 25, "q"));
    await screen.findByText("q-00");
    await settleAll();
    expect(calls().filter((c) => c.namespace === "checkout")).toHaveLength(4);
    expect(calls().filter((c) => c.namespace === "payments")).toHaveLength(20);
  });
});
