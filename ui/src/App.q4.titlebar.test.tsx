/**
 * cs-ui-q4 q4-4 [red] — defect 1 on the App title bar (grid cells, one-line controls, one context name).
 * jsdom applies no stylesheet, so the contract is class tokens on the two title-bar cells plus the visible-text
 * inventory of the context name. Measured at base 0f0f0068: the name is a text node twice in the window
 * (cluster-banner chip + the status pill `banner-pill`); the native select value is not a text node.
 * Mocks mirror App.stickyns.test.tsx. Planner-owned, READ-ONLY for implementers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { ListTableArgs, PodDelta, WatchBatch, WatchPodsArgs, WatchStatus } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; unwatched: boolean; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  tableCalls: [] as unknown[],
}));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  const page = (args: ListTableArgs, gvr: string, rows: unknown[], columns: unknown[] = []) => ({
    clusterId: args.clusterId,
    gvr,
    namespaced: gvr !== "v1/namespaces",
    namespace: gvr === "v1/namespaces" || args.allNamespaces ? null : args.namespace,
    columns,
    rows,
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
  });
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
    listResourceTable: async (args: ListTableArgs) => {
      fake.tableCalls.push(args);
      if (args.resource === "namespaces") {
        const row = (name: string) => ({ uid: `ns-${name}`, name, namespace: null, resourceVersion: "1", createdAt: null, cells: [name] });
        return page(args, "v1/namespaces", ["checkout", "default", "kube-system"].map(row));
      }
      if (args.resource === "secrets") {
        return page(
          args,
          "v1/secrets",
          [{ uid: "s-1", name: "db-creds", namespace: "checkout", resourceVersion: "1", createdAt: null, cells: ["db-creds", "s3cr3t-STATUS", "c2VjcmV0"] }],
          [
            { name: "Name", type: "string", format: "name", priority: 0, description: "" },
            { name: "Status", type: "string", format: "", priority: 0, description: "" },
            { name: "Data", type: "string", format: "", priority: 0, description: "" },
          ],
        );
      }
      return actual.listResourceTable(args);
    },
  };
});

const subs = () => fake.subs as Sub[];
const last = () => subs()[subs().length - 1];

function upsert(r: PodRow): PodDelta {
  return { op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r };
}
function emit(sub: Sub, deltas: PodDelta[], status: WatchStatus | null = null) {
  sub.seq += 1;
  act(() =>
    sub.onBatch({ clusterId: sub.args.clusterId, subscriptionId: sub.id, gvr: "v1/pods", seq: sub.seq, deltas, status }),
  );
}
function sync(sub: Sub, rows: PodRow[]) {
  emit(sub, [{ op: "resyncStart" }, ...rows.map(upsert), { op: "resyncDone" }], { state: "live" });
}

const POD = MOCK_PODS[1];
const PAY = MOCK_PODS[4]; // payments-6c7d8f9b-xk2l4 · checkout · ContainerCreating

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(last(), [POD, PAY]);
  await within(zone("main")).findByText(POD.name);
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const classes = (el: HTMLElement) => el.className.split(/\s+/);
/** Left cell = the one holding the logo; right cell = the one holding the context picker. */
const leftCell = () => screen.getByTestId("titlebar-logo").parentElement as HTMLElement;
const rightCell = () => screen.getByTestId("context-picker").parentElement as HTMLElement;
const CLUSTER = "prod-eu-west";
/** Visible occurrences of the context name in the whole window (native <option> rows and `sr-only` text excluded). */
const nameOccurrences = () =>
  screen.queryAllByText(CLUSTER, { ignore: "option, script, style" }).filter((e) => e.closest(".sr-only") === null);

beforeEach(() => {
  fake.subs.length = 0;
  fake.tableCalls.length = 0;
});

describe("App title bar — cells cannot overlap (defect 1)", () => {
  it("the left cell spans the 1fr column and clips; the right cell never wraps", async () => {
    render(<App />);
    await connectTo(CLUSTER);
    const left = classes(leftCell());
    expect(left).toContain("col-start-1");
    expect(left).toContain("col-end-3");
    expect(left).toContain("min-w-0");
    expect(left).toContain("overflow-hidden");
    expect(classes(rightCell())).toContain("whitespace-nowrap");
  });

  it("the right cell stays in the third column", async () => {
    render(<App />);
    await connectTo(CLUSTER);
    const right = classes(rightCell());
    expect(right).toContain("col-start-3");
    expect(right).toContain("col-end-4");
  });

  it("Mark as safe never wraps and never shrinks", async () => {
    render(<App />);
    await connectTo(CLUSTER);
    const toggle = await screen.findByTestId("safe-cluster-toggle");
    expect(classes(toggle)).toContain("whitespace-nowrap");
    expect(classes(toggle)).toContain("shrink-0");
  });

  it("the context select has a bounded width so a long name cannot push the buttons", async () => {
    render(<App />);
    await connectTo(CLUSTER);
    expect(classes(screen.getByTestId("context-picker")).some((t) => /^max-w-/.test(t))).toBe(true);
  });
});

describe("App title bar — the context name is shown once (defect 1)", () => {
  it("connected: exactly one visible occurrence of the name in the whole window besides the picker value", async () => {
    render(<App />);
    await connectTo(CLUSTER);
    // The banner chip is the single visible text node; the select value is not a text node and the
    // status bar / tabs / breadcrumb do not repeat it. The status pill keeps the name as `sr-only` text
    // (App.icons.test.tsx pins `banner.textContent` to contain it and the `context` icon).
    expect(nameOccurrences()).toHaveLength(1);
    expect(screen.getByTestId("cluster-banner").textContent).toBe(CLUSTER);
  });

  it("guard: the status pill still announces the name (sr-only) and keeps the context icon", async () => {
    render(<App />);
    await connectTo(CLUSTER);
    const pill = screen.getByTestId("banner-pill");
    expect(pill.textContent).toContain(CLUSTER);
    expect(pill.querySelector('[data-icon="context"]')).not.toBeNull();
  });

  it("guard: the banner button and the picker keep their accessible names", async () => {
    render(<App />);
    await connectTo(CLUSTER);
    expect(screen.getByRole("button", { name: `Change cluster: ${CLUSTER}` })).toBeTruthy();
    expect(screen.getByLabelText("Kubernetes context")).toBeTruthy();
    expect(within(screen.getByTestId("titlebar")).getByTestId("cluster-banner").getAttribute("title")).toBe(CLUSTER);
  });
});

