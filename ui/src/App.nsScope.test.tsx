/**
 * CS-43 (slice 43-3) — App wiring of the namespace scope control
 * (openspec/changes/cs-43-namespace-scope/design.md §5). Harness follows
 * App.nspicker.test.tsx (controllable `watchPods` fake + captured registry).
 *
 * Covered: the control mounts instead of the old picker, choosing retargets
 * the focused Pods tab IN PLACE (one tab, watch re-subscribed for the new
 * pin), the handler never opens a second tab while a scope tab exists, and
 * the control issues no watch request until it is used.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { CommandRegistry, DispatchResult } from "./lib/commands/registry";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({ subs: [] as unknown[], registry: null as unknown }));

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

vi.mock("./lib/commands/registry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/commands/registry")>();
  return {
    ...actual,
    createCommandRegistry: (...args: Parameters<typeof actual.createCommandRegistry>) => {
      const registry = actual.createCommandRegistry(...args);
      fake.registry = registry;
      return registry;
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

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

const POD: PodRow = MOCK_PODS[1];
const upsert = (r: PodRow): PodDelta => ({
  op: "upsert",
  uid: `uid-${r.namespace}-${r.name}`,
  resourceVersion: "1",
  createdAt: null,
  row: r,
});
const sync = (sub: Sub, r: PodRow = POD) =>
  emit(sub, [{ op: "resyncStart" }, upsert(r), { op: "resyncDone" }], { state: "live" });

async function connected() {
  render(<App />);
  const picker = await screen.findByTestId("context-picker");
  fireEvent.change(picker, { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(last());
  await screen.findByTestId("pods-table");
}

function switchNamespace(namespace: string): DispatchResult {
  const registry = fake.registry as CommandRegistry | null;
  if (registry === null) throw new Error("registry not captured");
  let result: DispatchResult | null = null;
  act(() => {
    result = registry.dispatch({ id: "workbench.switchNamespace", args: { namespace }, source: "palette" }, { clusterConnected: true });
  });
  if (result === null) throw new Error("no dispatch result");
  return result;
}

const trigger = () => within(screen.getByTestId("titlebar")).getByTestId("ns-scope-trigger");
const tabCount = () => within(screen.getByTestId("zone-main")).getAllByRole("tab").length;

beforeEach(() => {
  fake.subs.length = 0;
  fake.registry = null;
});

describe("App — namespace scope control (CS-43)", () => {
  it("mounts the scope control (not the old picker) once a cluster is connected", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    expect(screen.queryByTestId("ns-scope-trigger")).toBeNull();
    fireEvent.change(screen.getByTestId("context-picker"), { target: { value: "prod-eu-west" } });
    await waitFor(() => expect(subs().length).toBe(1));
    sync(last());
    await screen.findByTestId("pods-table");
    expect(trigger().getAttribute("aria-disabled")).not.toBe("true");
    expect(trigger().textContent).toContain("checkout");
    expect(screen.queryByTestId("ns-picker-trigger")).toBeNull();
  });

  it("choosing a typed namespace retargets the Pods tab in place: one tab, watch re-subscribed", async () => {
    await connected();
    const tabsBefore = tabCount();
    fireEvent.click(trigger());
    const filter = screen.getByTestId("ns-scope-filter");
    fireEvent.change(filter, { target: { value: "payments" } });
    await screen.findByRole("option", { name: /payments/ });
    // The only row matching the filter is active: Enter chooses it.
    fireEvent.keyDown(filter, { key: "Enter" });
    await waitFor(() => expect(last().args.namespace).toBe("payments"));
    expect(tabCount()).toBe(tabsBefore);
    expect(trigger().textContent).toContain("payments");
  });

  it("clicking All namespaces retargets the Pods tab to `*` and the control shows it", async () => {
    await connected();
    const tabsBefore = tabCount();
    fireEvent.click(trigger());
    fireEvent.click(screen.getByTestId("ns-scope-option-all"));
    await waitFor(() => expect(trigger().textContent).toContain("All namespaces"));
    expect(tabCount()).toBe(tabsBefore);
  });

  it("workbench.switchNamespace with a scope tab changes its pin and opens no second tab", async () => {
    await connected();
    const tabsBefore = tabCount();
    expect(switchNamespace("payments")).toMatchObject({ ok: true, value: { namespace: "payments" } });
    await waitFor(() => expect(last().args.namespace).toBe("payments"));
    expect(tabCount()).toBe(tabsBefore);
  });

  it("the control sends no watch request until it is used", async () => {
    await connected();
    const before = subs().length;
    expect(trigger()).toBeTruthy();
    expect(subs()).toHaveLength(before);
  });
});
