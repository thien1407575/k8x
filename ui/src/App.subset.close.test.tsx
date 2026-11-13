/**
 * CS-06b-2b acceptance tests — security review cs-06b-2a follow-ups in the
 * App (openspec/changes/cs-06b-2b-columns-views/design.md §App wiring):
 * - LOW: closes started outside a run (merged tooLarge, stopWatch, …) are
 *   tracked and the NEXT run awaits them before requesting any watch — the
 *   per-cluster cap is never hit by not-yet-closed watches;
 * - MEDIUM: after a merged tooLarge the subset store keeps no rows (count-only
 *   placeholders) — late batches of the closed watches change nothing and
 *   the warning count is frozen.
 *
 * `watchPods` fake: `holdUnwatch` keeps every `unwatch()` pending until
 * `releaseUnwatch()`; `closingAtOpen` = how many unwatch calls were still
 * pending when this watch was requested.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = {
  args: WatchPodsArgs;
  onBatch: (b: WatchBatch) => void;
  id: string;
  unwatchCalled: boolean;
  closed: boolean;
  seq: number;
  closingAtOpen: number;
};

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  holdUnwatch: false,
  pendingUnwatch: [] as (() => void)[],
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const all = fake.subs as Sub[];
      const closingAtOpen = all.filter((s) => s.unwatchCalled && !s.closed).length;
      const sub: Sub = {
        args,
        onBatch,
        id: `w-${all.length + 1}`,
        unwatchCalled: false,
        closed: false,
        seq: 0,
        closingAtOpen,
      };
      all.push(sub);
      return {
        subscriptionId: sub.id,
        unwatch: async () => {
          sub.unwatchCalled = true;
          if (fake.holdUnwatch) await new Promise<void>((resolve) => fake.pendingUnwatch.push(resolve));
          sub.closed = true;
        },
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];
const subOf = (namespace: string) => {
  const s = subs().find((x) => x.args.namespace === namespace && !x.unwatchCalled);
  if (!s) throw new Error(`no open watch for ${namespace}`);
  return s;
};

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.namespace}-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
}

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
const sync = (sub: Sub, rows: PodRow[]) =>
  emit(sub, [{ op: "resyncStart" }, ...rows.map(upsert), { op: "resyncDone" }], { state: "live" });

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(last(), [pod("home-1", "checkout")]);
  await screen.findByText("home-1");
}

async function applyFilter(text: string) {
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

function releaseUnwatch() {
  fake.holdUnwatch = false;
  const pending = fake.pendingUnwatch.splice(0);
  act(() => {
    for (const resolve of pending) resolve();
  });
}

/** Subset `-n web,api` whose `api` watch tripped Rust's own UXR-10 gate. */
async function tooLargeSubset() {
  await connected();
  await applyFilter("-n web,api");
  await waitFor(() => expect(subs()).toHaveLength(3));
  sync(subOf("web"), [pod("w-1", "web"), pod("w-2", "web")]);
  fake.holdUnwatch = true;
  emit(subOf("api"), [], { state: "tooLarge", count: 2500, limit: 2000 });
  const warning = await screen.findByTestId("large-list-warning");
  expect(warning.textContent).toContain("2502");
  // the parts are being closed (sequentially — the first close is still pending)
  await waitFor(() => expect(subs().slice(1).some((s) => s.unwatchCalled)).toBe(true));
  expect(subs().slice(1).some((s) => s.closed)).toBe(false);
  return warning;
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.holdUnwatch = false;
  fake.pendingUnwatch.length = 0;
});
afterEach(() => {
  releaseUnwatch();
  vi.useRealTimers();
});

describe("App — pending closes are awaited before a new run (security review LOW)", () => {
  it("Load anyway waits for the tooLarge closes before opening any namespace", async () => {
    const warning = await tooLargeSubset();
    const before = subs().length;
    fireEvent.click(within(warning).getByTestId("load-anyway"));
    await flush();
    expect(subs()).toHaveLength(before); // nothing requested while closes pend

    releaseUnwatch();
    await waitFor(() => expect(subs()).toHaveLength(before + 2));
    expect(subs().slice(before).map((s) => [s.args.namespace, s.args.allowLarge, s.closingAtOpen])).toEqual([
      ["web", true, 0],
      ["api", true, 0],
    ]);
  });

  it("a close from stopWatch (live tab closed) is awaited by the next run", async () => {
    await connected();
    fake.holdUnwatch = true;
    fireEvent.click(screen.getByRole("button", { name: "Close Pods · checkout" }));
    await waitFor(() => expect(subs()[0].unwatchCalled).toBe(true));
    fireEvent.click(await screen.findByTestId("open-pods"));
    await flush();
    expect(subs()).toHaveLength(1);

    releaseUnwatch();
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(last().closingAtOpen).toBe(0);
  });
});

describe("App — merged tooLarge keeps no rows (security review MEDIUM)", () => {
  it("late batches of the closed watches neither render rows nor change the warning", async () => {
    await tooLargeSubset();
    const web = subs().find((s) => s.args.namespace === "web");
    if (!web) throw new Error("no web watch");
    // in-flight batches that were already queued when the close was requested
    emit(web, Array.from({ length: 40 }, (_, i) => upsert(pod(`late-${i}`, "web"))));
    emit(web, [{ op: "resyncStart" }, ...Array.from({ length: 40 }, (_, i) => upsert(pod(`s-${i}`, "web")))]);
    await flush();
    const warning = screen.getByTestId("large-list-warning");
    expect(warning.textContent).toContain("2502");
    expect(screen.queryAllByTestId(/^pod-row-/)).toHaveLength(0);
    expect(screen.queryByText("late-0")).toBeNull();
  });
});
