/**
 * CS-15 acceptance tests — logs viewer wired into the CS-18a shell
 * (openspec/changes/cs-15-logs-viewer/design.md §"App wiring";
 * ui-shell §3 session kinds + §13.3 W5/W7 fallback, UXR-6/UXR-14).
 *
 * `watchPods`, `startLogs` and `podContainers` are controllable fakes; the
 * rest runs in fixture mode (same pattern as App.shell.test.tsx).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { LogEvent, PodDelta, StartLogsArgs, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_POD_CONTAINERS, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type LogCall = { args: StartLogsArgs; onEvent: (e: LogEvent) => void; stop: ReturnType<typeof vi.fn> };

const fake = vi.hoisted(() => ({ subs: [] as unknown[], logs: [] as unknown[] }));

vi.mock("./lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
    podContainers: async (_clusterId: string, _namespace: string, pod: string) =>
      structuredClone(
        MOCK_POD_CONTAINERS[pod] ?? {
          containers: [{ name: "app", kind: "main", restartCount: 0 }],
          defaultContainer: "app",
        },
      ),
    startLogs: async (args: StartLogsArgs, onEvent: (e: LogEvent) => void) => {
      const stop = vi.fn(async () => undefined);
      fake.logs.push({ args, onEvent, stop });
      return { sessionId: `l-${fake.logs.length}`, stop };
    },
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];
const logCalls = () => fake.logs as LogCall[];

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

const POD = MOCK_PODS[1]; // checkout-api-6b8d7f5c9-q8f2j (checkout)
const TITLE = `Logs · pod/${POD.name}`;

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [POD, MOCK_PODS[2]]);
  await screen.findByText(POD.name);
}

let seq = 0;
function logStatus(c: LogCall, status: Extract<LogEvent, { kind: "status" }>["status"]) {
  seq += 1;
  act(() => c.onEvent({ kind: "status", seq, status }));
}

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const tabsIn = (z: "main" | "bottom" | "right") => within(zone(z)).queryAllByRole("tab");

async function openLogs() {
  fireEvent.click(screen.getByRole("button", { name: `Logs for ${POD.name}` }));
  await waitFor(() => expect(logCalls().length).toBeGreaterThan(0));
}

function closeTab(title: string) {
  fireEvent.click(screen.getByRole("button", { name: `Close ${title}` }));
}

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.logs.length = 0;
  seq = 0;
});

describe("App — logs viewer (CS-15)", () => {
  it("the pods row Logs button opens a pinned logs tab in the bottom zone and starts the stream", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openLogs();
    const tabs = tabsIn("bottom");
    expect(tabs).toHaveLength(1);
    expect(tabs[0].textContent).toContain(TITLE);
    expect(tabs[0].getAttribute("aria-selected")).toBe("true");
    expect(logCalls()[0].args).toMatchObject({
      clusterId: "prod-eu-west",
      namespace: POD.namespace,
      pod: POD.name,
      container: "api",
      follow: true,
      tailLines: 500,
    });
    expect(within(zone("bottom")).getByTestId("logs-lines")).toBeTruthy();
    // The pods table stays live in main (logs never steal the pods view).
    expect(within(zone("main")).getByTestId("pods-view")).toBeTruthy();
  });

  it("opening logs of the same pod again focuses the existing tab (no duplicate stream)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openLogs();
    fireEvent.click(screen.getByRole("tab", { name: /Pods · checkout/ }));
    fireEvent.click(screen.getByRole("button", { name: `Logs for ${POD.name}` }));
    await waitFor(() => expect(tabsIn("bottom")[0].getAttribute("aria-selected")).toBe("true"));
    expect(tabsIn("bottom")).toHaveLength(1);
    expect(logCalls()).toHaveLength(1);
  });

  it("closing a LIVE logs tab asks to stop the stream; Cancel keeps it, Stop and close stops it", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openLogs();
    logStatus(logCalls()[0], { state: "live" });

    closeTab(TITLE);
    const dialog = await screen.findByTestId("confirm-stop-session");
    expect(dialog.getAttribute("role")).toBe("alertdialog");
    expect(dialog.textContent).toContain(POD.name);
    fireEvent.click(within(dialog).getByTestId("confirm-cancel"));
    expect(screen.queryByTestId("confirm-stop-session")).toBeNull();
    expect(tabsIn("bottom")).toHaveLength(1);
    expect(logCalls()[0].stop).not.toHaveBeenCalled();

    closeTab(TITLE);
    fireEvent.click(within(await screen.findByTestId("confirm-stop-session")).getByTestId("confirm-stop"));
    await waitFor(() => expect(logCalls()[0].stop).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole("tab", { name: new RegExp(`Logs · pod/${POD.name}`) })).toBeNull());
    expect(screen.queryByTestId("confirm-stop-session")).toBeNull();
  });

  it("Escape in the confirm cancels", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openLogs();
    logStatus(logCalls()[0], { state: "live" });
    closeTab(TITLE);
    const dialog = await screen.findByTestId("confirm-stop-session");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByTestId("confirm-stop-session")).toBeNull();
    expect(tabsIn("bottom")).toHaveLength(1);
  });

  it("an ended logs tab closes without a confirm", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openLogs();
    logStatus(logCalls()[0], { state: "live" });
    logStatus(logCalls()[0], { state: "ended", reason: "eof" });
    closeTab(TITLE);
    expect(screen.queryByTestId("confirm-stop-session")).toBeNull();
    await waitFor(() => expect(screen.queryByTestId("zone-bottom")).toBeNull());
  });

  it("Close all keeps a live logs tab", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openLogs();
    logStatus(logCalls()[0], { state: "live" });
    fireEvent.click(screen.getByRole("button", { name: `Tab actions for ${TITLE}` }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close all" }));
    expect(tabsIn("bottom")).toHaveLength(1);
    expect(logCalls()[0].stop).not.toHaveBeenCalled();
  });

  it("switching the window context keeps the logs session running on its pinned cluster (never stale)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await openLogs();
    logStatus(logCalls()[0], { state: "live" });
    await connectTo("kind-k8x-test");
    const tab = screen.getByRole("tab", { name: new RegExp(`Logs · pod/${POD.name}`) });
    expect(within(tab).getByTestId("tab-context").textContent).toBe("prod-eu-west");
    expect(within(tab).queryByTestId("tab-stale")).toBeNull();
    expect(logCalls()[0].stop).not.toHaveBeenCalled();
    fireEvent.click(tab);
    expect(await within(zone("bottom")).findByTestId("logs-lines")).toBeTruthy();
    expect(screen.queryByTestId("stale-tab")).toBeNull();
    expect(logCalls()).toHaveLength(1);
  });
});
