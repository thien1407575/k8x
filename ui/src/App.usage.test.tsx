/**
 * CS-17 Step B acceptance tests — App wiring of pod usage
 * (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" App wiring):
 * the pods table polls `podUsageList` for EXACTLY the live subscription's
 * scope, `r` / Refresh also refresh usage (manual floor 1 s), and the
 * inspector uses `podUsage` without App passing a loader.
 *
 * `watchPods`, `podUsageList`, `podUsage` and `describePod` are
 * controllable fakes; the rest runs in fixture mode.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type {
  PodDelta,
  PodDescribe,
  PodUsage,
  PodUsageList,
  PodUsageListArgs,
  WatchBatch,
  WatchPodsArgs,
} from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";
import { MOCK_METRICS_HINT, MOCK_POD_USAGE } from "./lib/metrics/fixtures";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  usageLists: [] as unknown[],
  usages: [] as string[],
  unavailableClusters: new Set<string>(),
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
    podUsageList: async (args: PodUsageListArgs): Promise<PodUsageList> => {
      fake.usageLists.push(structuredClone(args));
      if (fake.unavailableClusters.has(args.clusterId)) {
        return {
          source: "metricsServer",
          state: { state: "unavailable", reason: "metricsApiUnavailable", hint: MOCK_METRICS_HINT },
          items: [],
          truncated: false,
        };
      }
      return {
        source: "metricsServer",
        state: { state: "available" },
        items: Object.values(MOCK_POD_USAGE).map((u) =>
          structuredClone({ namespace: u.namespace, name: u.name, usage: u.total.usage, sample: u.sample }),
        ),
        truncated: false,
      };
    },
    podUsage: async (clusterId: string, namespace: string, pod: string): Promise<PodUsage> => {
      fake.usages.push(`${clusterId}:${namespace}:${pod}`);
      return { ...structuredClone(MOCK_POD_USAGE["checkout-api-6b8d7f5c9-q8f2j"]), namespace, name: pod };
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
const usageLists = () => fake.usageLists as PodUsageListArgs[];

function sync(sub: Sub, rows: PodRow[]) {
  const deltas: PodDelta[] = [
    { op: "resyncStart" },
    ...rows.map(
      (r): PodDelta => ({ op: "upsert", uid: `uid-${r.name}`, resourceVersion: "1", createdAt: null, row: r }),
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

const POD = MOCK_PODS[1]; // checkout-api-6b8d7f5c9-q8f2j (checkout) — fixture usage 140m / 176Mi
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const grid = () => within(zone("main")).getByTestId("pods-scroll");

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [MOCK_PODS[0], POD]);
  await screen.findByText(POD.name);
}

async function applyFilter(text: string) {
  const input = screen.getByTestId("filter-input");
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.usageLists.length = 0;
  fake.usages.length = 0;
  fake.unavailableClusters.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("App — pods usage columns (CS-17 Step B)", () => {
  it("polls podUsageList for the live tab's pinned namespace and shows the columns", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await waitFor(() => expect(usageLists().length).toBeGreaterThanOrEqual(1));
    expect(usageLists()[0]).toEqual({
      clusterId: "prod-eu-west",
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: null,
    });
    expect(await screen.findByRole("columnheader", { name: "CPU" })).toBeTruthy();
    expect(screen.getByRole("columnheader", { name: "MEM" })).toBeTruthy();
    expect(screen.getByTestId(`pod-cpu-${POD.name}`).textContent).toBe("140m");
  });

  it("follows the subscription scope: -A and -l", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await waitFor(() => expect(usageLists().length).toBe(1));

    await applyFilter("-A");
    await waitFor(() => expect(subs().length).toBe(2));
    sync(lastSub(), [POD]);
    await waitFor(() =>
      expect(usageLists()[usageLists().length - 1]).toEqual({
        clusterId: "prod-eu-west",
        namespace: null,
        allNamespaces: true,
        labelSelector: null,
      }),
    );

    await applyFilter("-n checkout -l app=web");
    await waitFor(() => expect(subs().length).toBe(3));
    sync(lastSub(), [POD]);
    await waitFor(() =>
      expect(usageLists()[usageLists().length - 1]).toEqual({
        clusterId: "prod-eu-west",
        namespace: "checkout",
        allNamespaces: false,
        labelSelector: "app=web",
      }),
    );
  });

  it("a cluster without metrics-server: columns kept with dashes + one notice (CS-40 D2)", async () => {
    fake.unavailableClusters.add("prod-eu-west");
    render(<App />);
    await connectTo("prod-eu-west");
    const notice = await screen.findByTestId("pods-usage-notice");
    expect(notice.textContent).toContain(`metrics-server not available — ${MOCK_METRICS_HINT}`);
    expect(screen.getByRole("columnheader", { name: "CPU" }).getAttribute("title")).toBe("Requires metrics-server");
    expect(screen.getByTestId(`pod-cpu-${POD.name}`).textContent).toBe("—");
    expect(screen.getByText(POD.name)).toBeTruthy();
  });

  it("`r` on the grid refreshes usage too (manual floor 1 s)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-13T10:00:00Z"));
    render(<App />);
    await connectTo("prod-eu-west");
    await waitFor(() => expect(usageLists().length).toBe(1));
    vi.setSystemTime(new Date("2026-11-13T10:00:02Z"));
    fireEvent.keyDown(grid(), { key: "r" });
    await waitFor(() => expect(usageLists().length).toBe(2));
  });

  it("the Refresh button refreshes usage too", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-13T10:00:00Z"));
    render(<App />);
    await connectTo("prod-eu-west");
    await waitFor(() => expect(usageLists().length).toBe(1));
    vi.setSystemTime(new Date("2026-11-13T10:00:02Z"));
    const button = screen.getByTestId("refresh-pods");
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(usageLists().length).toBe(2));
  });
});

describe("App — inspector usage (CS-17 Step B)", () => {
  it("Enter opens the inspector, whose Usage section loads podUsage for that pod", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    fireEvent.click(within(zone("main")).getByText(POD.name));
    fireEvent.keyDown(grid(), { key: "Enter" });
    // CS-34 (design.md "Default open sections"): Usage is closed by default; open it first.
    const toggle = await within(zone("right")).findByTestId("section-usage-toggle");
    if (toggle.getAttribute("aria-expanded") !== "true") fireEvent.click(toggle);
    const usage = await within(zone("right")).findByTestId("inspector-usage");
    await waitFor(() => expect(fake.usages).toEqual([`prod-eu-west:${POD.namespace}:${POD.name}`]));
    expect(await within(usage).findByTestId("inspector-usage-cpu-total")).toBeTruthy();
  });
});
