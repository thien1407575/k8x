/**
 * CS-55 (slice 55-1) acceptance tests — App wiring of the Pods Status header sort
 * (openspec/changes/cs-55-pod-status-sort/design.md §2.3, spec.md). RED until 55-1:
 * (a) the Status header cycles none, asc, desc, none and orders rows by severity;
 * (b) starting it clears an applied `--sort-by` and Copy-as-kubectl emits none;
 * (c) it is exclusive with the Name (kubectl), CPU (usage) and Ports sorts.
 *
 * Harness = App.podColumns.test.tsx (controllable `watchPods` + `podUsageList` fakes).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, PodUsageList, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";
import { MOCK_POD_USAGE } from "./lib/metrics/fixtures";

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
    podUsageList: async (): Promise<PodUsageList> => ({
      source: "metricsServer",
      state: { state: "available" },
      items: Object.values(MOCK_POD_USAGE).map((u) =>
        structuredClone({ namespace: u.namespace, name: u.name, usage: u.total.usage, sample: u.sample }),
      ),
      truncated: false,
    }),
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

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

// MOCK_PODS: [0] CrashLoopBackOff (err), [1] Running api, [2] Running worker, [3] Pending (warn).
const CRASH: PodRow = { ...MOCK_PODS[0], ports: [{ container: "app", name: null, port: 9090, protocol: "TCP" }] };
const RUN_API: PodRow = { ...MOCK_PODS[1], ports: [{ container: "app", name: null, port: 80, protocol: "TCP" }] };
const RUN_WORKER: PodRow = { ...MOCK_PODS[2], ports: [] };
const PEND: PodRow = { ...MOCK_PODS[3], ports: [{ container: "app", name: null, port: 8080, protocol: "TCP" }] };
// Arrival order is deliberately NOT severity order; liveStore orders rows by namespace/name (R-55-1-A).
const ROWS = [RUN_WORKER, PEND, CRASH, RUN_API];
const id = (r: PodRow) => `pod-row-${r.name}`;
const DEFAULT_ORDER = [RUN_API, CRASH, PEND, RUN_WORKER].map(id); // store order: namespace, name
const ASC = [CRASH, PEND, RUN_API, RUN_WORKER].map(id); // err, warn, ok (name asc)
const DESC = [RUN_API, RUN_WORKER, PEND, CRASH].map(id);

async function connect() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(lastSub(), ROWS);
  await screen.findByTestId(id(ROWS[0]));
}

const table = () => screen.getByTestId("pods-table");
const rowOrder = () =>
  within(table())
    .getAllByTestId(/^pod-row-/)
    .map((tr) => tr.getAttribute("data-testid"));
const aria = (name: string) => screen.getByRole("columnheader", { name }).getAttribute("aria-sort");
const click = (testid: string) => fireEvent.click(screen.getByTestId(testid));
const filterText = () => (screen.getByTestId("filter-input") as HTMLInputElement).value;
const apply = (text: string) => {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
};

beforeEach(() => {
  fake.subs.length = 0;
});
afterEach(() => {
  Reflect.deleteProperty(navigator, "clipboard");
});

describe("App — pods Status sort (CS-55)", () => {
  it("(a) cycles none → asc → desc → none; rows follow severity, then back to arrival order", async () => {
    await connect();
    expect(aria("Status")).toBe("none");
    expect(rowOrder()).toEqual(DEFAULT_ORDER);

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("ascending"));
    expect(rowOrder()).toEqual(ASC);

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("descending"));
    expect(rowOrder()).toEqual(DESC);

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("none"));
    expect(rowOrder()).toEqual(DEFAULT_ORDER);
  });

  it("(b) starting it clears an applied --sort-by; Copy as kubectl emits no --sort-by", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await connect();
    apply("--sort-by=.metadata.name");
    await waitFor(() => expect(filterText()).toContain("--sort-by=.metadata.name"));
    await waitFor(() => expect(aria("Name")).toBe("ascending"));

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("ascending"));
    expect(aria("Name")).toBe("none");
    expect(filterText()).not.toContain("--sort-by");
    expect(rowOrder()).toEqual(ASC);

    click("copy-kubectl");
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = String((writeText.mock.calls as unknown[][])[0][0]);
    expect(copied).toContain("kubectl get pods");
    expect(copied).not.toContain("--sort-by");
  });

  it("(c) exclusive with the Name, CPU and Ports sorts, in both directions", async () => {
    await connect();

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("ascending"));
    click("pods-sort-name");
    await waitFor(() => expect(aria("Name")).toBe("ascending"));
    expect(aria("Status")).toBe("none");

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("ascending"));
    expect(aria("Name")).toBe("none");

    click("pods-sort-cpu");
    await waitFor(() => expect(aria("CPU")).toBe("ascending"));
    expect(aria("Status")).toBe("none");

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("ascending"));
    expect(aria("CPU")).toBe("none");

    click("pods-sort-ports");
    await waitFor(() => expect(aria("Ports")).toBe("ascending"));
    expect(aria("Status")).toBe("none");

    click("pods-sort-status");
    await waitFor(() => expect(aria("Status")).toBe("ascending"));
    expect(aria("Ports")).toBe("none");
    expect(rowOrder()).toEqual(ASC);
  });
});
