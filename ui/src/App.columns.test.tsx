/**
 * CS-06b-2c-1 acceptance tests — per-tab column hide/show + resize in the
 * App (UXR-11; openspec/changes/cs-06b-2c-columns-autocomplete/design.md
 * §App wiring):
 * - the columns menu and the resize handles drive the LIVE tab's column
 *   state (`setColumns`) — never a watch, never the filter route;
 * - the state travels with the tab (history Alt+←/→); a new tab starts with
 *   the default columns; Esc clears the filter, not the columns.
 *
 * Harness = App.route.test.tsx (controllable `watchPods` fake + registry).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { CommandRegistry, DispatchResult } from "./lib/commands/registry";
import { COLUMN_WIDTH_STEP, DEFAULT_COLUMN_WIDTH } from "./lib/table/podColumns";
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

async function flush() {
  for (let i = 0; i < 5; i += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

const table = () => screen.getByTestId("pods-table");
const headerTexts = () => within(table()).getAllByRole("columnheader").map((h) => h.textContent);
const thOf = (id: string) => {
  const th = within(table()).getByTestId(`pods-resize-${id}`).closest("th");
  if (!th) throw new Error(`no th for ${id}`);
  return th;
};
const toggle = (id: string) => {
  fireEvent.click(screen.getByTestId("pods-columns-button"));
  fireEvent.click(screen.getByTestId(`pods-column-toggle-${id}`));
  fireEvent.keyDown(screen.getByTestId("pods-columns-menu"), { key: "Escape" });
};
const filterText = () => (screen.getByTestId("filter-input") as HTMLInputElement).value;
const back = () => fireEvent.keyDown(window, { key: "ArrowLeft", altKey: true });

beforeEach(() => {
  fake.subs.length = 0;
  fake.registry = null;
});

describe("App — per-tab columns (CS-06b-2c-1)", () => {
  it("hiding a column and resizing another never reopens a watch", async () => {
    await connected();
    toggle("node");
    await waitFor(() => expect(headerTexts()).not.toContain("Node"));
    expect(within(screen.getByTestId(`pod-row-${POD.name}`)).queryByText(POD.node ?? "")).toBeNull();
    fireEvent.keyDown(within(table()).getByTestId("pods-resize-restarts"), { key: "ArrowRight" });
    await waitFor(() => expect(thOf("restarts").style.width).toBe(`${DEFAULT_COLUMN_WIDTH + COLUMN_WIDTH_STEP}px`));
    await flush();
    expect(subs()).toHaveLength(1);
    expect(subs()[0].unwatched).toBe(false);
  });

  it("columns travel with the tab: a new tab starts default, Alt+← brings the hidden/resized columns back", async () => {
    await connected();
    toggle("node");
    fireEvent.keyDown(within(table()).getByTestId("pods-resize-restarts"), { key: "ArrowRight" });
    await waitFor(() => expect(headerTexts()).not.toContain("Node"));

    expect(showWorkloads("web")).toMatchObject({ ok: true });
    await waitFor(() => expect(last().args.namespace).toBe("web"));
    sync(last(), { ...POD, namespace: "web" });
    await waitFor(() => expect(headerTexts()).toContain("Node"));
    expect(thOf("restarts").style.width).toBe("");

    back();
    await waitFor(() => expect(last().args.namespace).toBe("checkout"));
    sync(last());
    await waitFor(() => expect(headerTexts()).not.toContain("Node"));
    expect(thOf("restarts").style.width).toBe(`${DEFAULT_COLUMN_WIDTH + COLUMN_WIDTH_STEP}px`);
  });

  it("a filter keeps the columns and the columns keep the filter; Esc clears only the filter", async () => {
    await connected();
    const input = screen.getByTestId("filter-input");
    fireEvent.change(input, { target: { value: "-l app=web" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(subs()).toHaveLength(2));
    sync(last());
    await screen.findByTestId("pods-table");
    toggle("ip");
    await waitFor(() => expect(headerTexts()).not.toContain("IP"));
    await flush();
    expect(subs()).toHaveLength(2);
    expect(filterText()).toBe("-l app=web");

    fireEvent.keyDown(screen.getByTestId("filter-input"), { key: "Escape" });
    await waitFor(() => expect(subs()).toHaveLength(3));
    sync(last());
    await waitFor(() => expect(filterText()).toBe(""));
    expect(headerTexts()).not.toContain("IP");
  });
});
