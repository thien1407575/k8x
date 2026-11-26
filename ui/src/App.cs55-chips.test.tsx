/**
 * CS-55 (slice 55-1, part B) acceptance tests — App wiring of the Pods status quick-filter chips
 * (openspec/changes/cs-55-pod-status-sort/design.md §2.6, spec.md). RED until 55-1:
 * (a) 4 chips, one click filters, several chips OR;
 * (b) chips AND with the typed filter, and combine with the Status sort;
 * (c) Esc in the filter bar clears the chips; they survive a typed server-filter resubscribe;
 * (d) client-side only: no new subscription, Copy-as-kubectl unchanged.
 *
 * Harness = App.cs55.test.tsx (controllable `watchPods` fake).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({ subs: [] as unknown[] }));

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

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.namespace}-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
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

// MOCK_PODS: [0] CrashLoopBackOff (err), [1] Running api, [2] Running worker, [3] Pending (warn).
const CRASH: PodRow = MOCK_PODS[0];
const RUN_API: PodRow = MOCK_PODS[1];
const RUN_WORKER: PodRow = MOCK_PODS[2];
const PEND: PodRow = MOCK_PODS[3];
// Arrival order is deliberately NOT severity order.
const ROWS = [RUN_WORKER, PEND, CRASH, RUN_API];
const id = (r: PodRow) => `pod-row-${r.name}`;

async function connect() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(lastSub(), ROWS);
  await screen.findByTestId(id(ROWS[0]));
}

const table = () => screen.getByTestId("pods-table");
const rowOrder = () =>
  within(table())
    .queryAllByTestId(/^pod-row-/)
    .map((tr) => tr.getAttribute("data-testid"));
const chip = (k: string) => screen.getByTestId(`pods-status-chip-${k}`);
const pressed = (k: string) => chip(k).getAttribute("aria-pressed");
const toggle = (k: string) => fireEvent.click(chip(k));
const apply = (text: string) => {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
};

beforeEach(() => {
  fake.subs.length = 0;
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("App — pods status chips (CS-55)", () => {
  it("(a) shows four unpressed chips with counts; one click filters, several combine with OR", async () => {
    await connect();
    for (const k of ["running", "pending", "failing", "completed"]) expect(pressed(k)).toBe("false");
    expect(screen.getByTestId("pods-status-chip-count-running").textContent).toBe("2");
    expect(screen.getByTestId("pods-status-chip-count-pending").textContent).toBe("1");
    expect(screen.getByTestId("pods-status-chip-count-failing").textContent).toBe("1");
    expect(screen.getByTestId("pods-status-chip-count-completed").textContent).toBe("0");
    expect(rowOrder()).toEqual([RUN_API, CRASH, PEND, RUN_WORKER].map(id));

    toggle("failing");
    await waitFor(() => expect(pressed("failing")).toBe("true"));
    expect(rowOrder()).toEqual([CRASH].map(id));

    toggle("pending");
    await waitFor(() => expect(pressed("pending")).toBe("true"));
    expect(rowOrder()).toEqual([CRASH, PEND].map(id)); // OR, store order (R-55-1-A)

    toggle("failing");
    await waitFor(() => expect(pressed("failing")).toBe("false"));
    expect(rowOrder()).toEqual([PEND].map(id));

    toggle("pending");
    await waitFor(() => expect(pressed("pending")).toBe("false"));
    expect(rowOrder()).toEqual([RUN_API, CRASH, PEND, RUN_WORKER].map(id)); // none active = no filter
  });

  it("(b) chips AND with the typed filter and combine with the Status sort", async () => {
    await connect();
    toggle("running");
    toggle("pending");
    await waitFor(() => expect(pressed("pending")).toBe("true"));
    expect(rowOrder()).toEqual([RUN_API, PEND, RUN_WORKER].map(id));

    apply("status:Pending"); // typed AND chips(running OR pending)
    await waitFor(() => expect(rowOrder()).toEqual([PEND].map(id)));
    expect(pressed("running")).toBe("true");
    expect(pressed("pending")).toBe("true");

    toggle("pending");
    toggle("failing"); // chips(running OR failing) AND status:Pending = nothing
    await waitFor(() => expect(pressed("failing")).toBe("true"));
    expect(screen.queryAllByTestId(/^pod-row-/)).toEqual([]); // empty result renders pods-empty, not the table (R-55-1-A)

    apply(""); // drop the typed term; chips stay
    await waitFor(() => expect(rowOrder()).toEqual([RUN_API, CRASH, RUN_WORKER].map(id)));

    fireEvent.click(screen.getByTestId("pods-sort-status")); // asc: err first
    await waitFor(() => expect(rowOrder()).toEqual([CRASH, RUN_API, RUN_WORKER].map(id)));
  });

  it("(c) Esc in the filter bar clears the chips; a typed server filter keeps them", async () => {
    await connect();
    toggle("failing");
    await waitFor(() => expect(pressed("failing")).toBe("true"));

    apply("-l app=web"); // server part changed -> resubscribe
    await waitFor(() => expect(subs().length).toBe(2));
    sync(lastSub(), ROWS);
    expect(pressed("failing")).toBe("true");
    await waitFor(() => expect(rowOrder()).toEqual([CRASH].map(id)));

    fireEvent.keyDown(screen.getByTestId("filter-input"), { key: "Escape" });
    await waitFor(() => expect(pressed("failing")).toBe("false"));
    await waitFor(() => expect(subs().length).toBe(3)); // bare resubscribe (existing B85 behaviour)
    sync(lastSub(), ROWS);
    await waitFor(() => expect(rowOrder()).toEqual([RUN_API, CRASH, PEND, RUN_WORKER].map(id)));
  });

  it("(d) client-side only: no resubscribe, and Copy as kubectl ignores the chips", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await connect();
    toggle("failing");
    toggle("pending");
    await waitFor(() => expect(pressed("pending")).toBe("true"));
    expect(subs().length).toBe(1);

    fireEvent.click(screen.getByTestId("copy-kubectl"));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String((writeText.mock.calls as unknown[][])[0][0]);
    expect(copied).toContain("kubectl get pods");
    expect(copied).not.toContain("field-selector");
    expect(copied).not.toContain("status.phase");
    expect(copied.toLowerCase()).not.toContain("failing");
    expect(copied.toLowerCase()).not.toContain("pending");
  });
});
