/**
 * CS-06b-1 acceptance tests — App wiring for filter grammar v2: column terms
 * and `--sort-by` stay local (no resubscribe), a pasted `kubectl get …`
 * resubscribes with its server part, "Copy as kubectl" uses the live
 * activity's pin (openspec/changes/cs-06b-1-filter-kubectl/design.md §App wiring).
 *
 * Same controllable `watchPods` fake as App.live.test.tsx.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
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

const fake = vi.hoisted(() => ({ subs: [] as unknown[] }));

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
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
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

const CRASH = MOCK_PODS[0]; // checkout-api-7d9f8b6c4-x2k9p, 7 restarts
const RUNNING = MOCK_PODS[1]; // checkout-api-6b8d7f5c9-q8f2j, 0 restarts
const BACKOFF = MOCK_PODS[5]; // payments-6c7d8f9b-r9t2w, 5 restarts

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  emit(
    last(),
    [{ op: "resyncStart" }, ...[CRASH, RUNNING, BACKOFF].map(upsert), { op: "resyncDone" }],
    { state: "live" },
  );
  await screen.findByText(CRASH.name);
}

async function applyFilter(text: string) {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

const rowOrder = () =>
  screen
    .getAllByTestId(/^pod-row-/)
    .map((r) => r.getAttribute("data-testid")?.replace("pod-row-", ""));

const writeText = vi.fn<(text: string) => Promise<void>>();

beforeEach(() => {
  fake.subs.length = 0;
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
  vi.useRealTimers();
});

describe("App — filter grammar v2 (CS-06b-1)", () => {
  it("column filter is local: hides rows without resubscribing", async () => {
    await connected();
    await applyFilter("restarts>3");
    await waitFor(() => expect(screen.queryByText(RUNNING.name)).toBeNull());
    expect(screen.getByText(CRASH.name)).toBeTruthy();
    expect(screen.getByText(BACKOFF.name)).toBeTruthy();
    expect(subs()).toHaveLength(1);
  });

  it("--sort-by reorders rows locally without resubscribing", async () => {
    await connected();
    expect(rowOrder()).toEqual([RUNNING.name, CRASH.name, BACKOFF.name]); // store order (ns, name)
    await applyFilter("--sort-by=.status.containerStatuses[0].restartCount");
    await waitFor(() => expect(rowOrder()).toEqual([RUNNING.name, BACKOFF.name, CRASH.name]));
    expect(subs()).toHaveLength(1);
  });

  it("a pasted kubectl command resubscribes with its server part and notes ignored flags", async () => {
    await connected();
    const first = last();
    await applyFilter("kubectl get pods -n web -l app=api -w --context other-ctx");
    await waitFor(() => expect(subs()).toHaveLength(2));
    expect(first.unwatched).toBe(true);
    expect(last().args).toEqual({
      clusterId: "prod-eu-west", // the activity pin — a pasted --context is never honoured
      namespace: "web",
      allNamespaces: false,
      labelSelector: "app=api",
      allowLarge: false,
    });
    const note = screen.getByTestId("filter-ignored").textContent ?? "";
    expect(note).toContain("--context");
    expect(note).not.toContain("other-ctx");
  });

  it("Copy as kubectl uses the live activity's context and namespace", async () => {
    await connected();
    await applyFilter("-l app=web restarts>3");
    await act(async () => {
      fireEvent.click(screen.getByTestId("copy-kubectl"));
    });
    expect(writeText).toHaveBeenCalledWith("kubectl get pods --context prod-eu-west -n checkout -l app=web");
    expect(screen.getByTestId("copy-kubectl-status").textContent).toContain("restarts>3");
  });
});
