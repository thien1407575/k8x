/**
 * CS-21-1 acceptance — Ctrl+B / `workbench.toggleSideBar` flips the sidebar's
 * `navState.collapsed` (same state as the rail toggle button). Spec-owner
 * ruling A 2026-11-16. Harness copied from App.nav.test.tsx.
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

const ctrlB = () => fireEvent.keyDown(window, { key: "b", ctrlKey: true });

describe("App — Ctrl+B toggles the sidebar (CS-21-1, ruling A)", () => {
  it("Ctrl+B collapses to the rail and a second Ctrl+B restores the tree", async () => {
    render(<App />);
    await connect();
    expect(await screen.findByRole("tree", { name: "Resource types" })).toBeTruthy();
    ctrlB();
    await waitFor(() => expect(screen.queryByRole("tree")).toBeNull());
    expect(screen.getByTestId("nav-rail")).toBeTruthy();
    expect(screen.getByTestId("nav-toggle").getAttribute("aria-expanded")).toBe("false");
    ctrlB();
    expect(await screen.findByRole("tree", { name: "Resource types" })).toBeTruthy();
  });

  it("shares state with the rail button (button collapse, Ctrl+B expands)", async () => {
    render(<App />);
    await connect();
    fireEvent.click(await screen.findByTestId("nav-toggle"));
    expect(screen.queryByRole("tree")).toBeNull();
    ctrlB();
    expect(await screen.findByRole("tree", { name: "Resource types" })).toBeTruthy();
  });

  it("Ctrl+B is a no-op while a terminal has focus", async () => {
    render(<App />);
    await connect();
    const host = document.createElement("div");
    host.className = "terminal-view";
    const inner = document.createElement("textarea");
    host.appendChild(inner);
    document.body.appendChild(host);
    inner.focus();
    fireEvent.keyDown(inner, { key: "b", ctrlKey: true });
    expect(screen.getByRole("tree", { name: "Resource types" })).toBeTruthy();
    host.remove();
  });
});
