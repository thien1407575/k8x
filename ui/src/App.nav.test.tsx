/**
 * CS-21-1 acceptance - the resource sidebar wired in App
 * (design.md section 21-1 "App wiring"; DECISIONS #34: clicks dispatch the
 * existing registry commands with source `menu`, never a cluster argument).
 * `watchPods` is a controllable fake as in App.goto.test.tsx; discovery and
 * tables come from the mock adapter.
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
const last = () => subs()[subs().length - 1];
const upsert = (r: PodRow): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r });
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const selectedTitle = (z: "main" | "bottom" | "right") =>
  within(zone(z))
    .queryAllByRole("tab")
    .find((t) => t.getAttribute("aria-selected") === "true")?.textContent ?? "";

async function connect() {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  const sub = last();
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
  await within(zone("main")).findByText(MOCK_PODS[0].name);
}

describe("App — resource sidebar (CS-21-1)", () => {
  it("is absent before a cluster is connected, present after", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    expect(screen.queryByTestId("nav-sidebar")).toBeNull();
    await connect();
    expect(screen.getByTestId("nav-sidebar")).toBeTruthy();
    await screen.findByTestId("nav-item-pods");
  });

  it("clicking a kind opens (or focuses) its tab in the main zone", async () => {
    render(<App />);
    await connect();
    fireEvent.click(await screen.findByTestId("nav-item-apps/v1/deployments"));
    await waitFor(() => expect(selectedTitle("main")).toContain("Resources · apps/v1/deployments"));
    expect(screen.getByTestId("nav-item-apps/v1/deployments").getAttribute("aria-current")).toBe("page");
    fireEvent.click(screen.getByTestId("nav-item-pods"));
    await waitFor(() => expect(selectedTitle("main")).toContain("Pods"));
    expect(screen.getByTestId("nav-item-pods").getAttribute("aria-current")).toBe("page");
    // re-clicking the deployments item focuses the existing tab (dedupe), no second tab
    fireEvent.click(screen.getByTestId("nav-item-apps/v1/deployments"));
    await waitFor(() => expect(selectedTitle("main")).toContain("Resources · apps/v1/deployments"));
    expect(within(zone("main")).getAllByRole("tab").filter((t) => t.textContent?.includes("deployments"))).toHaveLength(1);
  });

  it("a cluster-scoped kind opens pinned to all namespaces (no namespace argument)", async () => {
    render(<App />);
    await connect();
    fireEvent.click(await screen.findByTestId("nav-group-cluster"));
    fireEvent.click(await screen.findByTestId("nav-item-v1/nodes"));
    await waitFor(() => expect(selectedTitle("main")).toContain("Resources · v1/nodes"));
  });

  it("the toggle collapses the sidebar to a rail and restores it", async () => {
    render(<App />);
    await connect();
    fireEvent.click(await screen.findByTestId("nav-toggle"));
    expect(screen.queryByRole("tree")).toBeNull();
    expect(screen.getByTestId("nav-rail")).toBeTruthy();
    fireEvent.click(screen.getByTestId("nav-toggle"));
    expect(await screen.findByRole("tree", { name: "Resource types" })).toBeTruthy();
  });
});
