/**
 * CS-40 (slice 40-2) implementer-owned App tests
 * (openspec/changes/cs-40-pod-columns-actions/tasks.md "Implementer-owned test"):
 * (a) the Columns menu of a live pods tab lists CPU, MEM, Ports, Logs and toggling
 *     Ports / Logs hides / shows them;
 * (b) metrics-server unavailable → CPU / MEM headers + dash cells + the one notice;
 * (c) a subset view (multi-namespace) lists no CPU / MEM;
 * (d) the Ports header sorts rows by first port (null last, both directions) and
 *     starting the usage sort clears it;
 * (e) the text filter `8080` finds a pod by port.
 *
 * Harness = App.usage.test.tsx (controllable `watchPods` + `podUsageList` fakes).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, PodUsageList, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_PODS } from "./lib/mock-data";
import { MOCK_METRICS_HINT, MOCK_POD_USAGE } from "./lib/metrics/fixtures";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  unavailable: false,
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
    podUsageList: async (): Promise<PodUsageList> => {
      if (fake.unavailable) {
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

const HTTP: PodRow = {
  ...MOCK_PODS[0],
  ports: [{ container: "app", name: "http", port: 8080, protocol: "TCP" }],
};
const DNS: PodRow = {
  ...MOCK_PODS[1],
  ports: [{ container: "dns", name: null, port: 53, protocol: "UDP" }],
};
const BARE: PodRow = { ...MOCK_PODS[2], ports: [] };
const ROWS = [HTTP, DNS, BARE];

async function connect(rows: PodRow[] = ROWS) {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(lastSub(), rows);
  await screen.findByTestId(`pod-row-${rows[0].name}`);
}

const table = () => screen.getByTestId("pods-table");
const headerTexts = () => within(table()).getAllByRole("columnheader").map((h) => h.textContent);
const rowOrder = () =>
  within(table())
    .getAllByTestId(/^pod-row-/)
    .map((tr) => tr.getAttribute("data-testid"));
const openMenu = () => fireEvent.click(screen.getByTestId("pods-columns-button"));
const closeMenu = () => fireEvent.keyDown(screen.getByTestId("pods-columns-menu"), { key: "Escape" });
const toggle = (id: string) => {
  openMenu();
  fireEvent.click(screen.getByTestId(`pods-column-toggle-${id}`));
  closeMenu();
};

beforeEach(() => {
  fake.subs.length = 0;
  fake.unavailable = false;
});

describe("App — pods columns (CS-40)", () => {
  it("(a) the Columns menu lists CPU, MEM, Ports, Logs; Ports and Logs hide and show", async () => {
    await connect();
    openMenu();
    const menu = screen.getByTestId("pods-columns-menu");
    expect(within(menu).getByTestId("pods-column-toggle-cpu").textContent).toBe("CPU");
    expect(within(menu).getByTestId("pods-column-toggle-mem").textContent).toBe("MEM");
    expect(within(menu).getByTestId("pods-column-toggle-ports").textContent).toBe("Ports");
    expect(within(menu).getByTestId("pods-column-toggle-logs").textContent).toBe("Logs");
    closeMenu();

    expect(headerTexts()).toContain("Ports");
    expect(screen.getAllByRole("button", { name: /^Logs for / })).toHaveLength(ROWS.length);

    toggle("ports");
    await waitFor(() => expect(headerTexts()).not.toContain("Ports"));
    expect(screen.queryByTestId(`pod-ports-${HTTP.name}`)).toBeNull();
    toggle("logs");
    await waitFor(() => expect(screen.queryAllByRole("button", { name: /^Logs for / })).toHaveLength(0));

    toggle("ports");
    await waitFor(() => expect(headerTexts()).toContain("Ports"));
    expect(screen.getByTestId(`pod-ports-${HTTP.name}`).textContent).toBe("8080");
    toggle("logs");
    await waitFor(() => expect(screen.getAllByRole("button", { name: /^Logs for / })).toHaveLength(ROWS.length));
  });

  it("(b) metrics-server unavailable: CPU / MEM headers and dash cells stay, one notice shows", async () => {
    fake.unavailable = true;
    await connect();
    const notice = await screen.findByTestId("pods-usage-notice");
    expect(notice.textContent).toContain(`metrics-server not available — ${MOCK_METRICS_HINT}`);
    expect(screen.getAllByTestId("pods-usage-notice")).toHaveLength(1);
    expect(screen.getByRole("columnheader", { name: "CPU" }).getAttribute("title")).toBe("Requires metrics-server");
    expect(screen.getByRole("columnheader", { name: "MEM" }).getAttribute("title")).toBe("Requires metrics-server");
    expect(screen.getByTestId(`pod-cpu-${HTTP.name}`).textContent).toBe("—");
    expect(screen.getByTestId(`pod-mem-${HTTP.name}`).textContent).toBe("—");
  });

  it("(c) a subset view (multi-namespace) lists no CPU / MEM", async () => {
    await connect();
    const input = screen.getByTestId("filter-input");
    fireEvent.change(input, { target: { value: "-n checkout,web" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(subs().length).toBeGreaterThanOrEqual(3));
    for (const sub of subs().slice(1)) sync(sub, ROWS);
    await screen.findByTestId("pods-table");
    openMenu();
    expect(screen.queryByTestId("pods-column-toggle-cpu")).toBeNull();
    expect(screen.queryByTestId("pods-column-toggle-mem")).toBeNull();
    expect(screen.getByTestId("pods-column-toggle-ports")).toBeTruthy();
    expect(screen.getByTestId("pods-column-toggle-logs")).toBeTruthy();
  });

  it("(d) the Ports header sorts by first port (no ports last, both directions); a usage sort clears it", async () => {
    await connect();
    const th = () => screen.getByRole("columnheader", { name: "Ports" });
    const id = (r: PodRow) => `pod-row-${r.name}`;
    expect(th().getAttribute("aria-sort")).toBe("none");

    fireEvent.click(screen.getByTestId("pods-sort-ports"));
    await waitFor(() => expect(th().getAttribute("aria-sort")).toBe("ascending"));
    expect(rowOrder()).toEqual([id(DNS), id(HTTP), id(BARE)]);

    fireEvent.click(screen.getByTestId("pods-sort-ports"));
    await waitFor(() => expect(th().getAttribute("aria-sort")).toBe("descending"));
    expect(rowOrder()).toEqual([id(HTTP), id(DNS), id(BARE)]);

    fireEvent.click(screen.getByTestId("pods-sort-cpu"));
    await waitFor(() => expect(th().getAttribute("aria-sort")).toBe("none"));
    expect(screen.getByRole("columnheader", { name: "CPU" }).getAttribute("aria-sort")).toBe("ascending");
  });

  it("(e) the text filter finds a pod by port", async () => {
    await connect();
    const input = screen.getByTestId("filter-input");
    fireEvent.change(input, { target: { value: "8080" } });
    fireEvent.keyDown(input, { key: "Enter" });
    await waitFor(() => expect(rowOrder()).toEqual([`pod-row-${HTTP.name}`]));
  });
});
