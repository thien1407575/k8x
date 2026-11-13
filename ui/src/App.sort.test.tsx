/**
 * CS-06b-2b acceptance tests — App wiring for sort by header click: the
 * click rewrites the APPLIED filter to its canonical text with the new
 * `--sort-by` (descending = `--sort-by=-<path>`), sorts locally and never
 * resubscribes (openspec/changes/cs-06b-2b-columns-views/design.md §App wiring).
 *
 * Same controllable `watchPods` fake as App.kubectl.test.tsx.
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
const filterText = () => (screen.getByTestId("filter-input") as HTMLInputElement).value;
const chips = () => screen.queryAllByTestId("filter-chip").map((c) => c.textContent ?? "");

beforeEach(() => {
  fake.subs.length = 0;
});
afterEach(() => {
  vi.useRealTimers();
});

describe("App — sort by header click (CS-06b-2b)", () => {
  it("click cycles ascending → descending → none, locally, without resubscribing", async () => {
    await connected();
    fireEvent.click(screen.getByTestId("pods-sort-restarts"));
    await waitFor(() => expect(rowOrder()).toEqual([RUNNING.name, BACKOFF.name, CRASH.name]));
    expect(filterText()).toBe("--sort-by=.status.containerStatuses[0].restartCount");
    expect(screen.getByTestId("pods-sort-restarts").closest("th")?.getAttribute("aria-sort")).toBe("ascending");

    fireEvent.click(screen.getByTestId("pods-sort-restarts"));
    await waitFor(() => expect(rowOrder()).toEqual([CRASH.name, BACKOFF.name, RUNNING.name]));
    expect(filterText()).toBe("--sort-by=-.status.containerStatuses[0].restartCount");
    expect(chips().some((c) => c.startsWith("--sort-by=-.status.containerStatuses[0].restartCount"))).toBe(true);
    expect(screen.getByTestId("pods-sort-restarts").closest("th")?.getAttribute("aria-sort")).toBe("descending");

    fireEvent.click(screen.getByTestId("pods-sort-restarts"));
    await waitFor(() => expect(filterText()).toBe(""));
    expect(rowOrder()).toEqual([RUNNING.name, CRASH.name, BACKOFF.name]); // store order (ns, name)
    expect(subs()).toHaveLength(1);
  });

  it("keeps every other part of the applied filter (canonical order) and never resubscribes", async () => {
    await connected();
    await applyFilter("-l app=checkout api restarts<9");
    await waitFor(() => expect(subs()).toHaveLength(2));
    emit(last(), [{ op: "resyncStart" }, ...[CRASH, RUNNING, BACKOFF].map(upsert), { op: "resyncDone" }], {
      state: "live",
    });
    fireEvent.click(await screen.findByTestId("pods-sort-name"));
    await waitFor(() =>
      expect(filterText()).toBe("-l app=checkout --sort-by=.metadata.name api restarts<9"),
    );
    fireEvent.click(screen.getByTestId("pods-sort-name"));
    await waitFor(() => expect(rowOrder()).toEqual([CRASH.name, RUNNING.name]));
    expect(filterText()).toBe("-l app=checkout --sort-by=-.metadata.name api restarts<9");
    expect(subs()).toHaveLength(2);
  });

  it("a typed --sort-by=-<path> sorts descending and marks the header", async () => {
    await connected();
    await applyFilter("--sort-by=-.metadata.name");
    await waitFor(() => expect(rowOrder()).toEqual([BACKOFF.name, CRASH.name, RUNNING.name]));
    expect(screen.getByTestId("pods-sort-name").closest("th")?.getAttribute("aria-sort")).toBe("descending");
    // another column starts ascending on it
    fireEvent.click(screen.getByTestId("pods-sort-age"));
    await waitFor(() => expect(filterText()).toBe("--sort-by=.metadata.creationTimestamp"));
    expect(subs()).toHaveLength(1);
  });

  it("a header click on a pasted command drops its ignored flags from the text", async () => {
    await connected();
    await applyFilter("kubectl get pods --token=SECRET-TOKEN-1 -w");
    fireEvent.click(await screen.findByTestId("pods-sort-name"));
    await waitFor(() => expect(filterText()).toBe("--sort-by=.metadata.name"));
    expect(filterText()).not.toContain("SECRET-TOKEN-1");
  });
});
