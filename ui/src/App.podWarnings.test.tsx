/**
 * CS-44 (slice 44-2) — App wiring of the Pods Warning column and the ListFrame header
 * (openspec/changes/cs-44-list-frame/design.md sections 6-8). Implementer-owned.
 * (a) a Warning event shows its reason in the pod's row; (b) no event → the empty glyph;
 * (c) a failing events call leaves the list intact; (d) hiding the column makes no events call;
 * (e) header title, placeholder and control order.
 *
 * Harness = App.cs55.test.tsx (controllable `watchPods`) + a fake `listResourceTable`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import App from "./App";
import type { ListTableArgs, PodDelta, ResourceTablePage, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  tableCalls: [] as unknown[],
  tableImpl: null as null | ((args: unknown) => Promise<unknown>),
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
    listResourceTable: async (args: ListTableArgs) => {
      if (args.resource === "events") {
        fake.tableCalls.push(args);
        if (fake.tableImpl !== null) return fake.tableImpl(args);
      }
      return actual.listResourceTable(args);
    },
  };
});

const subs = () => fake.subs as Sub[];
const eventCalls = () => fake.tableCalls as ListTableArgs[];
const lastSub = () => subs()[subs().length - 1];

const A: PodRow = { ...MOCK_PODS[1] };
const B: PodRow = { ...MOCK_PODS[2] };

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.namespace}-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
    ),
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

function eventsPage(rows: { ns: string; type: string; reason: string; object: string; message: string }[]): ResourceTablePage {
  const col = (name: string) => ({ name, type: "string", format: "", priority: 0, description: "" });
  return {
    clusterId: "prod-eu-west",
    gvr: "v1/events",
    namespaced: true,
    namespace: null,
    columns: ["Last Seen", "Type", "Reason", "Object", "Message"].map(col),
    rows: rows.map((r, i) => ({
      uid: `ev-${i}`,
      name: `ev.${i}`,
      namespace: r.ns,
      cells: ["1m", r.type, r.reason, r.object, r.message],
    })),
    truncatedRows: false,
    truncatedColumns: false,
  } as ResourceTablePage;
}

async function connect() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(lastSub(), [A, B]);
  await screen.findByTestId(`pod-row-${A.name}`);
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.tableCalls.length = 0;
  fake.tableImpl = null;
});
afterEach(() => {
  fake.tableImpl = null;
});

describe("App — pods Warning column + ListFrame header (CS-44)", () => {
  it("(a) a Warning event on a listed pod shows its reason in that row; (b) other pods show the glyph", async () => {
    fake.tableImpl = async () =>
      eventsPage([{ ns: A.namespace, type: "Warning", reason: "BackOff", object: `pod/${A.name}`, message: "Back-off restarting" }]);
    await connect();
    await waitFor(() => expect(screen.getByTestId(`pod-warning-${A.name}`).textContent).toBe("BackOff"));
    expect(screen.getByTestId(`pod-warning-${B.name}`).textContent).toBe("—");
    expect(eventCalls()[0]).toMatchObject({ group: "", version: "v1", resource: "events", fieldSelector: "type=Warning" });
  });

  it("(c) a failing events call leaves the Pods list intact with glyph cells and no error banner", async () => {
    fake.tableImpl = async () => {
      throw { kind: "k8s", code: 500, reason: "boom", hint: "x" };
    };
    await connect();
    await waitFor(() => expect(eventCalls().length).toBeGreaterThan(0));
    expect(screen.getByTestId(`pod-warning-${A.name}`).textContent).toBe("—");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("(d) hiding the Warning column makes no events call", async () => {
    await connect();
    await waitFor(() => expect(eventCalls().length).toBeGreaterThan(0));
    fireEvent.click(screen.getByTestId("pods-columns-button"));
    fireEvent.click(screen.getByTestId("pods-column-toggle-warning"));
    await waitFor(() => expect(screen.queryByTestId(`pod-warning-${A.name}`)).toBeNull());
    const before = eventCalls().length;
    fireEvent.click(screen.getByTestId("refresh-pods"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(eventCalls().length).toBe(before);
  });

  it("(e) header: title Pods, placeholder `Filter pods`, controls Refresh, Columns, Density", async () => {
    await connect();
    expect(screen.getByTestId("list-title").textContent).toBe("Pods");
    expect((screen.getByTestId("filter-input") as HTMLInputElement).placeholder).toBe("Filter pods");
    const order = [screen.getByTestId("refresh-pods"), screen.getByTestId("pods-columns-button"), screen.getByTestId("density-toggle")];
    for (let i = 0; i < order.length - 1; i++) {
      expect(order[i].compareDocumentPosition(order[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });
});
