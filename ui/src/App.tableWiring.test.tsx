/**
 * CS-35 G2 H1/H2 — the `table.*` settings and the bulk / row-menu surfaces reach the
 * real App -> ResourceTable path (not only components with injected props).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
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
const last = () => subs()[subs().length - 1];
const upsert = (r: PodRow): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r });
function sync(sub: Sub, rows: PodRow[]) {
  sub.seq += 1;
  const status: WatchStatus = { state: "live" };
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

async function openDeployments() {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [MOCK_PODS[1]]);
  await screen.findByText(MOCK_PODS[1].name);
  fireEvent.keyDown(window, { key: "P", ctrlKey: true, shiftKey: true });
  fireEvent.change(screen.getByTestId("palette-input"), { target: { value: ":deploy" } });
  expect(await screen.findByText("Deployment")).toBeTruthy();
  fireEvent.keyDown(screen.getByTestId("palette-input"), { key: "Enter" });
  const view = await within(screen.getByTestId("zone-main")).findByTestId("resource-view");
  await within(view).findByText("checkout-api");
  return view;
}

beforeEach(async () => {
  fake.subs.length = 0;
  await seedSettings({ windowOnClusterSwitch: "keepTabs", tableSortCycle: "threeState", tableRowMenuHover: "hover", tableConfirmTypeThreshold: 10 });
});

describe("App — table.* wiring (CS-35 G2 H1/H2)", () => {
  it("table.sortCycle twoState: a third header click keeps a sort; threeState clears it", async () => {
    await seedSettings({ tableSortCycle: "twoState" });
    render(<App />);
    const view = await openDeployments();
    const th = () => within(view).getByTestId("resource-colsort-0").closest("th") as HTMLElement;
    const click = () => fireEvent.click(within(view).getByTestId("resource-colsort-0"));
    click();
    expect(th().getAttribute("aria-sort")).toBe("ascending");
    click();
    expect(th().getAttribute("aria-sort")).toBe("descending");
    click();
    expect(th().getAttribute("aria-sort")).toBe("ascending");
  });

  it("table.sortCycle threeState (default): the third click clears the sort", async () => {
    render(<App />);
    const view = await openDeployments();
    const th = () => within(view).getByTestId("resource-colsort-0").closest("th") as HTMLElement;
    for (let i = 0; i < 3; i++) fireEvent.click(within(view).getByTestId("resource-colsort-0"));
    expect(th().getAttribute("aria-sort")).toBe("none");
  });

  it("the production path renders the bulk checkbox column and the bulk bar on selection", async () => {
    render(<App />);
    const view = await openDeployments();
    expect(within(view).queryByTestId("bulk-bar")).toBeNull();
    const boxes = within(view).getAllByTestId("bulk-select-row");
    expect(boxes.length).toBeGreaterThan(0);
    fireEvent.click(boxes[0]);
    expect(await within(view).findByTestId("bulk-bar")).toBeTruthy();
    expect(within(view).getByTestId("bulk-count").textContent).toContain("1");
  });

  it("mounts the row menu trigger per row (data-hover mirrors table.rowMenuHover)", async () => {
    render(<App />);
    const view = await openDeployments();
    expect(within(view).getAllByTestId("row-menu-trigger")[0].getAttribute("data-hover")).toBe("hover");
  });

  it("table.rowMenuHover always is passed to the row menu", async () => {
    await seedSettings({ tableRowMenuHover: "always" });
    render(<App />);
    const view = await openDeployments();
    expect(within(view).getAllByTestId("row-menu-trigger")[0].getAttribute("data-hover")).toBe("always");
  });
});
