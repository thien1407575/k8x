/**
 * CS-06b-2c-1 acceptance tests — watch close hardening in the App
 * (cs-06b-2b security review L1 + Info; openspec/changes/
 * cs-06b-2c-columns-autocomplete/design.md §App wiring):
 * - unmount closes every watch (missing test);
 * - a hung `unwatch` never blocks the next run forever: after
 *   CLOSE_WAIT_TIMEOUT_MS the run proceeds (Info: closingRef wait timeout);
 * - batches buffered while a subset run is still opening are bounded by the
 *   merged cap and end in the large-list warning with every watch closed
 *   (L1 — guard of the wiring; the bound itself is unit-tested in
 *   `liveMulti.pending.test.ts`).
 *
 * `watchPods` fake: `holdUnwatch` keeps `unwatch()` pending until released;
 * `holdOpen` = a namespace whose `watchPods` call stays pending until
 * `releaseOpen()`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { CLOSE_WAIT_TIMEOUT_MS } from "./lib/closeWait";
import { MERGED_HARD_MAX_ROWS } from "./lib/liveMulti";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = {
  args: WatchPodsArgs;
  onBatch: (b: WatchBatch) => void;
  id: string;
  unwatchCalled: boolean;
  seq: number;
};

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  holdUnwatch: false,
  pendingUnwatch: [] as (() => void)[],
  holdOpen: null as string | null,
  pendingOpen: [] as (() => void)[],
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      if (fake.holdOpen !== null && args.namespace === fake.holdOpen) {
        await new Promise<void>((resolve) => fake.pendingOpen.push(resolve));
      }
      const all = fake.subs as Sub[];
      const sub: Sub = { args, onBatch, id: `w-${all.length + 1}`, unwatchCalled: false, seq: 0 };
      all.push(sub);
      return {
        subscriptionId: sub.id,
        unwatch: async () => {
          sub.unwatchCalled = true;
          if (fake.holdUnwatch) await new Promise<void>((resolve) => fake.pendingUnwatch.push(resolve));
        },
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null = null) {
  sub.seq += 1;
  const batch: WatchBatch = {
    clusterId: sub.args.clusterId,
    subscriptionId: sub.id,
    gvr: "v1/pods",
    seq: sub.seq,
    deltas,
    status,
  };
  act(() => sub.onBatch(batch));
}

const pod = (name: string, namespace: string): PodRow => ({ ...MOCK_PODS[1], name, namespace });
const upsert = (r: PodRow): PodDelta => ({
  op: "upsert",
  uid: `uid-${r.namespace}-${r.name}`,
  resourceVersion: "1",
  createdAt: null,
  row: r,
});

async function connected() {
  const view = render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  emit(last(), [{ op: "resyncStart" }, upsert(pod("home-1", "checkout")), { op: "resyncDone" }], { state: "live" });
  await screen.findByText("home-1");
  return view;
}

function applyFilter(text: string) {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.holdUnwatch = false;
  fake.pendingUnwatch.length = 0;
  fake.holdOpen = null;
  fake.pendingOpen.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
  fake.holdUnwatch = false;
  for (const resolve of fake.pendingUnwatch.splice(0)) resolve();
  fake.holdOpen = null;
  for (const resolve of fake.pendingOpen.splice(0)) resolve();
});

describe("App — watch close hardening (CS-06b-2c-1)", () => {
  it("unmount closes every watch of a subset (guard)", async () => {
    const view = await connected();
    applyFilter("-n web,api");
    await waitFor(() => expect(subs()).toHaveLength(3));
    view.unmount();
    await flush();
    expect(subs().map((s) => s.unwatchCalled)).toEqual([true, true, true]);
  });

  it("a hung close blocks the next run at most CLOSE_WAIT_TIMEOUT_MS", async () => {
    await connected();
    fake.holdUnwatch = true; // this unwatch never settles
    fireEvent.click(screen.getByRole("button", { name: "Close Pods · checkout" }));
    await waitFor(() => expect(subs()[0].unwatchCalled).toBe(true));
    const openPods = await screen.findByTestId("open-pods");

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    fireEvent.click(openPods);
    await flush();
    expect(subs()).toHaveLength(1); // still waiting for the close

    await act(async () => {
      await vi.advanceTimersByTimeAsync(CLOSE_WAIT_TIMEOUT_MS);
    });
    await flush();
    expect(subs()).toHaveLength(2); // the run gave up on the hung close and opened
    expect(last().args).toMatchObject({ namespace: "checkout", allowLarge: false });
  });

  it("rows buffered while a subset is opening over the merged cap end in the warning, every watch closed (L1 guard)", async () => {
    await connected();
    fake.holdOpen = "api";
    applyFilter("-n web,api");
    await waitFor(() => expect(subs()).toHaveLength(2)); // web opened, api pending
    const web = last();
    expect(web.args.namespace).toBe("web");
    const n = MERGED_HARD_MAX_ROWS + 1;
    emit(web, [{ op: "resyncStart" }, ...Array.from({ length: n }, (_, i) => upsert(pod(`b-${i}`, "web")))]);
    emit(web, [upsert(pod("late-1", "web"))]);

    fake.holdOpen = null;
    act(() => {
      for (const resolve of fake.pendingOpen.splice(0)) resolve();
    });
    const warning = await screen.findByTestId("large-list-warning");
    // the count freezes at the trip (as collapseMulti) — the late batch is ignored
    expect(warning.textContent).toContain(`has ${n} pods`);
    await waitFor(() => expect(subs().slice(1).every((s) => s.unwatchCalled)).toBe(true));
    expect(screen.queryAllByTestId(/^pod-row-/)).toHaveLength(0);
  });
});
