/**
 * CS-06b-2c-2 acceptance tests — App wiring of the titlebar namespace picker
 * (UXR-12 GUI half; openspec/changes/cs-06b-2c-2-autocomplete-views/design.md
 * §Namespace picker / §App wiring):
 * - cache-only list (rows + activity pins), opening sends NO request;
 * - exactly one name → the existing pin path (`workbench.switchNamespace`,
 *   source `menu`); 2..6 names → `-n a,b` written into the filter through the
 *   2a path (`canonicalFilter` → `handleApply`), keeping the other terms;
 * - never changes the cluster/context (DECISIONS #34), no new command.
 *
 * Harness = App.columns.test.tsx (controllable `watchPods` fake + registry).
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

function showWorkloads(namespace: string): DispatchResult {
  const registry = fake.registry as CommandRegistry | null;
  if (registry === null) throw new Error("registry not captured");
  let result: DispatchResult | null = null;
  act(() => {
    result = registry.dispatch({ id: "view.showWorkloads", args: { namespace }, source: "palette" }, { clusterConnected: true });
  });
  if (result === null) throw new Error("no dispatch result");
  return result;
}

const trigger = () => within(screen.getByTestId("titlebar")).getByTestId("ns-picker-trigger") as HTMLButtonElement;
const option = (ns: string) => screen.getByTestId(`ns-picker-option-${ns}`) as HTMLInputElement;
const filterText = () => (screen.getByTestId("filter-input") as HTMLInputElement).value;
const optionNames = () => screen.getAllByTestId(/^ns-picker-option-/).map((el) => (el.getAttribute("data-testid") ?? "").replace("ns-picker-option-", ""));
const addManual = (text: string) => {
  fireEvent.change(screen.getByTestId("ns-picker-manual"), { target: { value: text } });
  fireEvent.click(screen.getByTestId("ns-picker-add"));
};

beforeEach(() => {
  fake.subs.length = 0;
  fake.registry = null;
});

describe("App — titlebar namespace picker (CS-06b-2c-2)", () => {
  it("appears in the titlebar only once a cluster is connected", async () => {
    render(<App />);
    await screen.findByTestId("context-picker");
    expect(screen.queryByTestId("ns-picker-trigger")).toBeNull();
    fireEvent.change(screen.getByTestId("context-picker"), { target: { value: "prod-eu-west" } });
    await waitFor(() => expect(subs().length).toBe(1));
    sync(last());
    await screen.findByTestId("pods-table");
    expect(trigger().disabled).toBe(false);
  });

  it("lists cached namespaces only (rows + tab pins) and opening it sends no request", async () => {
    await connected();
    expect(showWorkloads("payments")).toMatchObject({ ok: true });
    await waitFor(() => expect(last().args.namespace).toBe("payments"));
    sync(last(), { ...POD, namespace: "payments" });
    await screen.findByTestId("pods-table");
    const before = subs().length;
    fireEvent.click(trigger());
    expect(optionNames()).toEqual(["checkout", "payments"]);
    fireEvent.keyDown(screen.getByTestId("ns-picker-panel"), { key: "Escape" });
    expect(subs()).toHaveLength(before);
  });

  it("2+ names write `-n a,b` into the filter of the current tab through the 2a path, keep the other terms, never change the context", async () => {
    await connected();
    const input = screen.getByTestId("filter-input");
    fireEvent.change(input, { target: { value: "-l app=web" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(subs()).toHaveLength(2));
    sync(last());
    await screen.findByTestId("pods-table");

    fireEvent.click(trigger());
    expect(option("checkout").checked).toBe(true); // the current pin starts checked
    addManual("payments");
    fireEvent.click(screen.getByTestId("ns-picker-apply"));

    await waitFor(() => expect(filterText()).toBe("-n checkout,payments -l app=web"));
    await waitFor(() => expect(subs()).toHaveLength(4)); // one watch per namespace
    expect(subs().slice(2).map((s) => s.args.namespace).sort()).toEqual(["checkout", "payments"]);
    expect(screen.getAllByTestId("filter-chip")[0].textContent).toContain("-n");
    expect((screen.getByTestId("context-picker") as HTMLSelectElement).value).toBe("prod-eu-west");
  });

  it("exactly one name keeps today's pin behaviour: a Pods tab pinned there, dispatched as `workbench.switchNamespace` from the menu", async () => {
    await connected();
    fireEvent.click(trigger());
    fireEvent.click(option("checkout")); // uncheck the pin
    addManual("payments");
    fireEvent.click(screen.getByTestId("ns-picker-apply"));

    await waitFor(() => expect(last().args.namespace).toBe("payments"));
    expect(filterText()).toBe("");
    expect(within(screen.getByTestId("breadcrumb")).getByTestId("breadcrumb-namespace").textContent).toBe("payments");
    const registry = fake.registry as CommandRegistry;
    const entry = registry.audit().filter((e) => e.id === "workbench.switchNamespace").pop();
    expect(entry).toMatchObject({ source: "menu", outcome: "ok", args: { namespace: "payments" } });
  });

  it("an agent still cannot reach the picker's effect on the filter: no command takes a namespace list", async () => {
    await connected();
    const registry = fake.registry as CommandRegistry;
    for (const d of registry.descriptors()) {
      const props = (d.args as { properties?: Record<string, unknown> }).properties ?? {};
      expect(Object.keys(props), d.id).not.toContain("namespaces");
    }
  });
});
