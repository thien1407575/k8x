/**
 * CS-26-4 acceptance - preview / pinned tabs wired in App (design.md R-26-5,
 * feature.md F2/F3, OQ-26-17). Sidebar clicks and the two Inspector entry
 * points open with `preview: true`; every other opener is untouched.
 * `watchPods`, `describePod` are controllable fakes as in App.inspector.test.tsx.
 * Planner-owned. IA-26-4-b: maintainer-approved test-only fix (2026-11-20) adds a
 * `nav-group-network` expand click before the 3 services queries; assertions unchanged.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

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
    describePod: async (_clusterId: string, namespace: string, pod: string): Promise<PodDescribe> => ({
      ...structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]),
      name: pod,
      namespace,
    }),
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map((r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r })),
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

const POD = MOCK_PODS[1];
const OTHER = MOCK_PODS[2];

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
// CS-46 integrity-ack: the right zone also holds the inspector's own frame tablist (role=tab),
// so the zone's tabs are the ones inside its tab STRIP only.
const tabsIn = (z: "main" | "bottom" | "right") => {
  const el = screen.queryByTestId(`zone-${z}`);
  const strip = el === null ? null : within(el).queryByTestId(`tabstrip-${z}`);
  return strip === null ? [] : within(strip).queryAllByRole("tab");
};
const selected = (z: "main" | "bottom" | "right") =>
  tabsIn(z).find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? "";
// Right zone (design §7): the frame owns Close and the visible Pin is gone; Pin stays in the tab menu.
const pinToggle = (tab: HTMLElement) => {
  const wrap = tab.parentElement as HTMLElement;
  const direct = within(wrap).queryByTestId("tab-pin-toggle");
  if (direct !== null) return direct;
  fireEvent.click(within(wrap).getByTestId("tab-menu-button"));
  return within(screen.getByTestId("tab-menu")).getByRole("menuitem", { name: /^(Pin|Unpin)$/ });
};
const grid = () => within(zone("main")).getByTestId("pods-scroll");
const press = (key: string) => fireEvent.keyDown(grid(), { key });

async function connect() {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [POD, OTHER]);
  await screen.findByText(POD.name);
  await screen.findByTestId("nav-item-pods");
}

/** Click a pod row (selects + opens the inspector, `openOnClick`). */
function clickPod(pod: PodRow) {
  fireEvent.click(within(zone("main")).getByText(pod.name));
}

/** Keyboard selection of a pod row (does NOT open the inspector). */
function selectByKeyboard(pod: PodRow) {
  grid().focus();
  const isSelected = () => screen.getByTestId(`pod-row-${pod.name}`).getAttribute("aria-selected") === "true";
  for (let i = 0; i < 4 && !isSelected(); i++) press("ArrowDown");
  for (let i = 0; i < 4 && !isSelected(); i++) press("ArrowUp");
  expect(isSelected()).toBe(true);
}

beforeEach(() => {
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
});

describe("App - main-tab preview and pin (CS-26-4, F2)", () => {
  it("a sidebar click replaces the preview tab instead of appending", async () => {
    render(<App />);
    await connect();
    expect(tabsIn("main")).toHaveLength(1);
    fireEvent.click(await screen.findByTestId("nav-item-apps/v1/deployments"));
    await waitFor(() => expect(selected("main")).toContain("Resources · apps/v1/deployments"));
    expect(tabsIn("main")).toHaveLength(1);
    expect(tabsIn("main")[0].getAttribute("data-preview")).toBe("true");
    // IA-26-4-b (maintainer-approved): expand the collapsed network group first,
    // as the frozen App.nav.test.tsx does for cluster/nodes. No assertion change.
    fireEvent.click(screen.getByTestId("nav-group-network"));
    fireEvent.click(screen.getByTestId("nav-item-v1/services"));
    await waitFor(() => expect(selected("main")).toContain("Resources · v1/services"));
    expect(tabsIn("main")).toHaveLength(1);
  });

  it("re-clicking the item of the preview tab only focuses it", async () => {
    render(<App />);
    await connect();
    fireEvent.click(await screen.findByTestId("nav-item-apps/v1/deployments"));
    await waitFor(() => expect(tabsIn("main")).toHaveLength(1));
    fireEvent.click(screen.getByTestId("nav-item-apps/v1/deployments"));
    expect(tabsIn("main")).toHaveLength(1);
    expect(selected("main")).toContain("Resources · apps/v1/deployments");
  });

  it("pinning the tab keeps it: the next sidebar click opens a new preview tab beside it", async () => {
    render(<App />);
    await connect();
    fireEvent.click(await screen.findByTestId("nav-item-apps/v1/deployments"));
    await waitFor(() => expect(selected("main")).toContain("apps/v1/deployments"));
    fireEvent.click(pinToggle(tabsIn("main")[0]));
    expect(tabsIn("main")[0].getAttribute("data-pinned")).toBe("true");
    fireEvent.click(screen.getByTestId("nav-group-network")); // IA-26-4-b: expand network group first
    fireEvent.click(screen.getByTestId("nav-item-v1/services"));
    await waitFor(() => expect(tabsIn("main")).toHaveLength(2));
    expect(tabsIn("main")[0].textContent).toContain("apps/v1/deployments");
    expect(tabsIn("main")[0].getAttribute("data-pinned")).toBe("true");
    expect(tabsIn("main")[1].textContent).toContain("v1/services");
    expect(tabsIn("main")[1].getAttribute("data-preview")).toBe("true");
    expect(selected("main")).toContain("v1/services");
  });

  it("a pinned Pods tab does not satisfy a sidebar click on Pods: a second Pods tab opens", async () => {
    render(<App />);
    await connect();
    fireEvent.click(pinToggle(tabsIn("main")[0]));
    fireEvent.click(screen.getByTestId("nav-item-pods"));
    await waitFor(() => expect(tabsIn("main")).toHaveLength(2));
    expect(tabsIn("main").map((t) => t.textContent?.includes("Pods"))).toEqual([true, true]);
    expect(tabsIn("main")[0].getAttribute("data-pinned")).toBe("true");
    expect(tabsIn("main")[1].getAttribute("data-pinned")).toBeNull();
  });

  it("Ctrl+click on a sidebar item always opens a new tab", async () => {
    render(<App />);
    await connect();
    fireEvent.click(await screen.findByTestId("nav-item-apps/v1/deployments"));
    await waitFor(() => expect(selected("main")).toContain("apps/v1/deployments"));
    fireEvent.click(screen.getByTestId("nav-group-network")); // IA-26-4-b: expand network group first
    fireEvent.click(screen.getByTestId("nav-item-v1/services"), { ctrlKey: true });
    await waitFor(() => expect(tabsIn("main")).toHaveLength(2));
    expect(tabsIn("main")[0].textContent).toContain("apps/v1/deployments");
  });
});

describe("App - Inspector keeps only pinned tabs (CS-26-4, F3)", () => {
  it("clicking a pod row opens the preview; the next row REPLACES it", async () => {
    render(<App />);
    await connect();
    clickPod(POD);
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    expect(tabsIn("right")[0].textContent).toContain(`pod/${POD.name}`);
    expect(tabsIn("right")[0].getAttribute("data-preview")).toBe("true");
    clickPod(OTHER);
    await waitFor(() => expect(tabsIn("right")[0].textContent).toContain(`pod/${OTHER.name}`));
    expect(tabsIn("right")).toHaveLength(1);
  });

  it("pin keeps the tab: the next row opens a second tab; re-opening the pinned object only switches", async () => {
    render(<App />);
    await connect();
    clickPod(POD);
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    fireEvent.click(pinToggle(tabsIn("right")[0]));
    clickPod(OTHER);
    await waitFor(() => expect(tabsIn("right")).toHaveLength(2));
    expect(tabsIn("right")[0].textContent).toContain(`pod/${POD.name}`);
    expect(tabsIn("right")[0].getAttribute("data-pinned")).toBe("true");
    expect(tabsIn("right")[1].textContent).toContain(`pod/${OTHER.name}`);
    expect(selected("right")).toContain(`pod/${OTHER.name}`);
    clickPod(POD);
    await waitFor(() => expect(selected("right")).toContain(`pod/${POD.name}`));
    expect(tabsIn("right")).toHaveLength(2);
  });

  it("Enter and d follow the same rule; Enter keeps focus on the grid, d moves it into the inspector", async () => {
    render(<App />);
    await connect();
    selectByKeyboard(POD);
    press("Enter");
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    expect(document.activeElement).toBe(grid());
    selectByKeyboard(OTHER);
    press("d");
    await waitFor(() => expect(document.activeElement).toBe(within(zone("right")).getByTestId("inspector-view")));
    expect(tabsIn("right")).toHaveLength(1);
    expect(tabsIn("right")[0].textContent).toContain(`pod/${OTHER.name}`);
  });
});
