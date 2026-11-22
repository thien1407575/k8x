/**
 * CS-H9 acceptance — titlebar Settings button and sidebar resize wiring
 * (openspec/changes/cs-h9-gear-sidebar-resize D1, D2, D4). READ-ONLY for implementers.
 * Harness copied from App.navToggle.test.tsx.
 */
import { describe, expect, it, vi } from "vitest";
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
      return { subscriptionId: sub.id, unwatch: async () => {} };
    },
  };
});

const subs = () => fake.subs as Sub[];
const upsert = (r: PodRow): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r });

async function connect() {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  const sub = subs()[subs().length - 1];
  sub.seq += 1;
  act(() =>
    sub.onBatch({
      clusterId: sub.args.clusterId,
      subscriptionId: sub.id,
      gvr: "v1/pods",
      seq: sub.seq,
      deltas: [{ op: "resyncStart" }, ...MOCK_PODS.slice(0, 2).map(upsert), { op: "resyncDone" }],
      status: { state: "live" },
    }),
  );
  await within(screen.getByTestId("zone-main")).findByText(MOCK_PODS[0].name);
}


const nav = () => screen.getByTestId("nav-sidebar");

describe("App — titlebar Settings button (CS-H9 D1)", () => {
  it("is shown without a cluster and opens the Settings panel", async () => {
    render(<App />);
    const button = within(screen.getByTestId("titlebar")).getByTestId("settings-button");
    expect(button.getAttribute("aria-label")).toBe("Settings");
    expect((button as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(button);
    expect(await screen.findByTestId("settings-panel")).toBeTruthy();
  });
});

describe("App — sidebar resize (CS-H9 D2, D4)", () => {
  it("the separator resizes the expanded sidebar", async () => {
    render(<App />);
    await connect();
    const sep = await screen.findByRole("separator", { name: "Resize sidebar" });
    expect(sep.getAttribute("aria-valuenow")).toBe("232");
    expect(nav().style.width).toBe("232px");
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    await waitFor(() => expect(nav().style.width).toBe("248px"));
    expect(screen.getByRole("separator", { name: "Resize sidebar" }).getAttribute("aria-valuenow")).toBe("248");
  });

  it("no separator while collapsed; the width survives collapse and expand", async () => {
    render(<App />);
    await connect();
    fireEvent.keyDown(await screen.findByRole("separator", { name: "Resize sidebar" }), { key: "End" });
    await waitFor(() => expect(nav().style.width).toBe("480px"));
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    await waitFor(() => expect(screen.queryByRole("tree")).toBeNull());
    expect(screen.queryByRole("separator", { name: "Resize sidebar" })).toBeNull();
    fireEvent.keyDown(window, { key: "b", ctrlKey: true });
    await screen.findByRole("tree", { name: "Resource types" });
    expect(nav().style.width).toBe("480px");
  });
});
