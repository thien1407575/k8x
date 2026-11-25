/**
 * CS-40 (slice 40-3) implementer-owned App tests
 * (openspec/changes/cs-40-pod-columns-actions/tasks.md "Implementer-owned test"):
 * (a) Logs: one container opens a logs tab; several -> the submenu item requests that container;
 * (b) Shell opens an exec tab for the chosen running container with `sh`; a safe cluster
 *     disables it and no tab opens;
 * (c) a quick-forward click starts the forward once with localPort 0; a rejection shows
 *     `Port forward failed: …` in `row-action-hint`;
 * (d) "Forward…" opens the existing port-forward dialog;
 * (e) Delete still opens the typed-confirm dialog (#40);
 * (f) keyboard: ArrowRight / ArrowLeft / Escape leave focus on the trigger after the menu closes.
 *
 * Harness = App.logs / App.shellkey / App.mutation tests (controllable fakes).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import { safeClusterSet } from "./lib/api";
import type { LogEvent, PodDelta, StartLogsArgs, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { Activity } from "./lib/shell/activity";
import { parseExecTarget } from "./lib/terminal/podExec";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type View = { activity: Activity };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  logs: [] as unknown[],
  views: [] as unknown[],
  forwards: [] as unknown[],
  forwardError: null as unknown,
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
    startLogs: async (args: StartLogsArgs, onEvent: (e: LogEvent) => void) => {
      const stop = vi.fn(async () => undefined);
      fake.logs.push({ args, onEvent, stop });
      return { sessionId: `l-${fake.logs.length}`, stop };
    },
  };
});

vi.mock("./lib/portForward/portForward", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/portForward/portForward")>();
  return {
    ...actual,
    startPortForward: async (args: unknown) => {
      fake.forwards.push(args);
      if (fake.forwardError !== null) throw fake.forwardError;
      const a = args as { clusterId: string; namespace: string; pod: string; remotePort: number };
      return {
        info: {
          forwardId: `f-${fake.forwards.length}`,
          clusterId: a.clusterId,
          namespace: a.namespace,
          pod: a.pod,
          remotePort: a.remotePort,
          localPort: 40001,
          localAddress: "127.0.0.1:40001",
          activeConnections: 0,
          totalConnections: 0,
          rejectedConnections: 0,
          connectionErrors: 0,
          bytesToPod: 0,
          bytesFromPod: 0,
        },
        stop: async () => undefined,
      };
    },
  };
});

vi.mock("./lib/mutation/mutation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/mutation/mutation")>();
  return {
    ...actual,
    mutationAccess: async () => ({ delete: "allowed", scale: "notApplicable", restart: "notApplicable" }),
    prepareMutation: async (args: { action: unknown; target: { namespace: string | null; name: string } }) => ({
      confirmId: "c-42",
      action: args.action,
      kind: "Pod",
      namespace: args.target.namespace ?? "",
      name: args.target.name,
      controller: null,
      currentReplicas: null,
      terminating: false,
      expiresInSecs: 120,
    }),
  };
});

vi.mock("./components/terminal/TerminalView", () => {
  function FakeTerminalView(props: {
    activity: Activity;
    visible: boolean;
    onSession: (activityId: string, sessionId: string | null) => void;
  }) {
    const { activity, onSession } = props;
    useEffect(() => {
      fake.views.push({ activity } satisfies View);
      onSession(activity.id, `t-${fake.views.length}`);
    }, []); // mount-only fake
    return <section data-testid="terminal-view" />;
  }
  return { TerminalView: FakeTerminalView, default: FakeTerminalView };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];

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

const ONE: PodRow = {
  ...MOCK_PODS[0],
  ports: [{ container: "api", name: "http", port: 8080, protocol: "TCP" }],
  containers: [{ name: "api", state: "running" }],
  defaultContainer: "api",
};
const MULTI: PodRow = {
  ...MOCK_PODS[1],
  ports: [
    { container: "api", name: "http", port: 8080, protocol: "TCP" },
    { container: "istio-proxy", name: null, port: 9090, protocol: "TCP" },
  ],
  containers: [
    { name: "api", state: "running" },
    { name: "istio-proxy", state: "running" },
  ],
  defaultContainer: "api",
};
const ROWS = [ONE, MULTI];

async function connect() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs().length).toBe(1));
  sync(lastSub(), ROWS);
  await screen.findByTestId(`pod-row-${ROWS[0].name}`);
}

const openMenu = (pod: PodRow) =>
  fireEvent.click(within(screen.getByTestId(`pod-row-${pod.name}`)).getByTestId("row-menu-trigger"));
const item = (id: string) => screen.getByTestId(id);
const tabsIn = (z: "main" | "bottom" | "right") => {
  const el = screen.queryByTestId(`zone-${z}`);
  return el === null ? [] : within(el).queryAllByRole("tab");
};

beforeEach(async () => {
  fake.subs.length = 0;
  fake.logs.length = 0;
  fake.views.length = 0;
  fake.forwards.length = 0;
  fake.forwardError = null;
  await safeClusterSet("prod-eu-west", null);
});

describe("App — pod row menu (CS-40)", () => {
  it("(a) Logs: one container opens the logs tab; several -> the submenu item requests that container", async () => {
    await connect();
    openMenu(ONE);
    fireEvent.click(item("row-menu-logs"));
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(1));
    expect(tabsIn("bottom")[0].textContent).toContain(`Logs · pod/${ONE.name}`);

    openMenu(MULTI);
    fireEvent.click(item("row-menu-logs"));
    fireEvent.click(item("row-menu-logs-istio-proxy"));
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(2));
    await waitFor(() => {
      const calls = fake.logs as { args: StartLogsArgs }[];
      expect(calls.some((c) => c.args.pod === MULTI.name && c.args.container === "istio-proxy")).toBe(true);
    });
  });

  it("(b) Shell opens an exec tab for the chosen running container with sh", async () => {
    await connect();
    openMenu(MULTI);
    fireEvent.click(item("row-menu-shell"));
    fireEvent.click(item("row-menu-shell-istio-proxy"));
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(1));
    const activity = (fake.views as View[])[0].activity;
    expect(parseExecTarget(activity.target)).toEqual({
      namespace: MULTI.namespace,
      pod: MULTI.name,
      container: "istio-proxy",
      shell: "sh",
    });
  });

  it("(b) safe cluster: Shell is aria-disabled and no tab opens", async () => {
    await safeClusterSet("prod-eu-west", true);
    await connect();
    openMenu(ONE);
    await waitFor(() => expect(item("row-menu-shell").getAttribute("aria-disabled")).toBe("true"));
    fireEvent.click(item("row-menu-shell"));
    expect(tabsIn("bottom")).toHaveLength(0);
    expect(fake.views).toHaveLength(0);
  });

  it("(c) a quick-forward click starts the forward once with localPort 0", async () => {
    await connect();
    openMenu(ONE);
    fireEvent.click(item("row-menu-portforward"));
    fireEvent.click(item("row-menu-portforward-8080-TCP"));
    await waitFor(() => expect(fake.forwards).toHaveLength(1));
    expect(fake.forwards[0]).toEqual({
      clusterId: "prod-eu-west",
      namespace: ONE.namespace,
      pod: ONE.name,
      remotePort: 8080,
      localPort: 0,
    });
  });

  it("(c) a rejected quick-forward shows `Port forward failed: …` in the row hint", async () => {
    fake.forwardError = { kind: "invalid", message: "port 8080 is not reachable" };
    await connect();
    openMenu(ONE);
    fireEvent.click(item("row-menu-portforward"));
    fireEvent.click(item("row-menu-portforward-8080-TCP"));
    const hint = await screen.findByTestId("row-action-hint");
    expect(hint.textContent).toBe("Port forward failed: port 8080 is not reachable");
  });

  it("(d) Forward… opens the existing port-forward dialog", async () => {
    await connect();
    openMenu(ONE);
    fireEvent.click(item("row-menu-portforward"));
    fireEvent.click(item("row-menu-portforward-dialog"));
    expect(await screen.findByTestId("port-forward-dialog")).toBeTruthy();
    expect(fake.forwards).toHaveLength(0);
  });

  it("(e) Delete still opens the typed-confirm dialog", async () => {
    await connect();
    openMenu(ONE);
    fireEvent.click(item("row-menu-delete"));
    const dialog = await screen.findByTestId("mutation-dialog");
    const ok = within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;
    expect(ok.disabled).toBe(true);
  });

  it("(f) keyboard: ArrowRight opens the submenu, ArrowLeft / Escape close it, Escape closes the menu with focus on the trigger", async () => {
    await connect();
    openMenu(MULTI);
    const trigger = within(screen.getByTestId(`pod-row-${MULTI.name}`)).getByTestId("row-menu-trigger");
    await waitFor(() => expect(document.activeElement).toBe(item("row-menu-logs")));

    fireEvent.keyDown(item("row-menu-logs"), { key: "ArrowRight" });
    expect(document.activeElement).toBe(item("row-menu-logs-api"));
    fireEvent.keyDown(item("row-menu-logs-api"), { key: "ArrowLeft" });
    expect(document.activeElement).toBe(item("row-menu-logs"));
    expect(screen.queryByTestId("row-menu-logs-api")).toBeNull();

    fireEvent.keyDown(item("row-menu-logs"), { key: "ArrowRight" });
    fireEvent.keyDown(item("row-menu-logs-api"), { key: "Escape" });
    expect(document.activeElement).toBe(item("row-menu-logs"));
    expect(screen.queryByRole("menu")).not.toBeNull();

    fireEvent.keyDown(item("row-menu-logs"), { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
