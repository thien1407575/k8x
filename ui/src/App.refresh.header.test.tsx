/**
 * cs-ui-q3 [red] slice q3-4 acceptance: the Pods view header says each thing
 * once and colours only abnormal state (principles 1 and 2 of
 * docs/vi/design/mockups/design-refresh-v1.html). Harness = App.live.test.tsx.
 * Planner-owned, READ-ONLY for implementers. The subset scope label
 * (App.subset.test.tsx) is NOT removed: it is the only place that lists the subset.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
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
const upsert = (r: PodRow): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r });
function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null) {
  sub.seq += 1;
  act(() => sub.onBatch({ clusterId: sub.args.clusterId, subscriptionId: sub.id, gvr: "v1/pods", seq: sub.seq, deltas, status }));
}
async function connected() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  const sub = subs()[0];
  emit(sub, [{ op: "resyncStart" }, upsert(MOCK_PODS[1]), { op: "resyncDone" }], { state: "live" });
  await screen.findByText(MOCK_PODS[1].name);
  return sub;
}
const TONE = /(^|\s)text-(ok|warn|err|info)(\s|$)/;

beforeEach(() => {
  fake.subs.length = 0;
});

describe("q3-4 Pods view header", () => {
  it("title and count stay; the repeated 'Pods . namespace: X' line is gone for a single namespace", async () => {
    await connected();
    expect(screen.getByTestId("list-title").textContent).toBe("Pods");
    expect(screen.getByTestId("list-count").textContent).toMatch(/1/);
    expect(screen.queryByTestId("pods-scope")).toBeNull();
  });

  it("Live is a neutral dot + text, not green text", async () => {
    await connected();
    const live = screen.getByTestId("live-status");
    expect(live.textContent).toContain("Live");
    expect(live.querySelector("svg")).not.toBeNull(); // dot stays: never colour alone
    expect(live.getAttribute("class") ?? "").not.toMatch(TONE);
  });

  it("abnormal connection state keeps its colour (reconnecting = warn)", async () => {
    const sub = await connected();
    emit(sub, [], { state: "reconnecting", attempt: 1 });
    await waitFor(() => expect(screen.getByTestId("live-status").getAttribute("class") ?? "").toContain("text-warn"));
  });

  it("the status chips live on their own row, not inside the title/filter header", async () => {
    await connected();
    const chips = screen.getByTestId("pods-status-chips");
    expect(chips.closest("header")).toBeNull();
    expect(screen.getByTestId("list-frame").contains(chips)).toBe(true);
  });
});
