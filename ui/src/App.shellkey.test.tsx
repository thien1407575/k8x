/**
 * cs-p1-hardening C1 (Zone C) — App-level acceptance for the `s` key
 * (openspec/changes/cs-p1-hardening/design.md §D-C1; CS-10b security-review-
 * zone-c LOW-2: there was no App-level test for `s`).
 *
 * (a) `s` on a selected pod row calls `podContainers(clusterId, namespace, pod)`
 *     exactly once; with exactly one main container it opens an exec tab in the
 *     BOTTOM zone for that container with the shell enum `"sh"`
 *     (`DEFAULT_EXEC_SHELL` — design-review R3: the enum, never `/bin/sh`;
 *     `/bin/sh` is only the argv the backend derives from it).
 * (b) an init-only pod (`containers` with only `kind: "init"`,
 *     `defaultContainer: null`) shows the R5 notice from openspec/changes/
 *     cs-10b-pod-exec/design-review.md and creates NO exec tab.
 *
 * Test-only item (design D-C1): no production edit. `./lib/api` is mocked like
 * App.inspector.test.tsx; TerminalView is a recording fake like
 * App.terminal.test.tsx so the exec target key — which carries the shell enum
 * (`exec/<ns>/<pod>/<container>/<shell>`) — is observable at the App level.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useEffect } from "react";
import App from "./App";
import type { PodContainers, PodDelta, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { Activity } from "./lib/shell/activity";
import { DEFAULT_EXEC_SHELL, parseExecTarget } from "./lib/terminal/podExec";
import { MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type View = { activity: Activity; unmounted: boolean };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  views: [] as unknown[],
  calls: [] as unknown[],
  /** podContainers result — configurable per test (single main vs init-only). */
  result: null as unknown,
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
    podContainers: async (clusterId: string, namespace: string, pod: string): Promise<PodContainers> => {
      fake.calls.push({ clusterId, namespace, pod });
      return structuredClone(fake.result) as PodContainers;
    },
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
      const view: View = { activity, unmounted: false };
      fake.views.push(view);
      onSession(activity.id, `t-${fake.views.length}`);
      return () => {
        view.unmounted = true;
      };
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

const POD = MOCK_PODS[1]; // checkout-api-6b8d7f5c9-q8f2j (checkout)
const OTHER = MOCK_PODS[2];

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
// An empty/hidden zone is ABSENT from the DOM (CS-18a B93) — absent = no tabs.
const tabsIn = (z: "main" | "bottom" | "right") => {
  const el = screen.queryByTestId(`zone-${z}`);
  return el === null ? [] : within(el).queryAllByRole("tab");
};
const grid = () => within(zone("main")).getByTestId("pods-scroll");
const press = (key: string) => fireEvent.keyDown(grid(), { key });

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [POD, OTHER]);
  await screen.findByText(POD.name);
}

/** Click the pod row → selected + grid focused. */
function selectPod() {
  fireEvent.click(within(zone("main")).getByText(POD.name));
  expect(screen.getByTestId(`pod-row-${POD.name}`).getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(grid());
}

/** R5 (cs-10b-pod-exec design-review): the exact empty notice. */
const R5_NOTICE =
  "This pod has no container you can open a shell in. Init and ephemeral containers can't be opened — choose another pod.";

beforeEach(() => {
  fake.subs.length = 0;
  fake.views.length = 0;
  fake.calls.length = 0;
  fake.result = {
    containers: [{ name: "app", kind: "main", restartCount: 0 }],
    defaultContainer: "app",
  } satisfies PodContainers;
});

describe("App — `s` pod shell key (cs-p1-hardening C1)", () => {
  it("s resolves containers once and opens a bottom exec tab with the shell enum sh (single main container)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    selectPod();
    press("s");
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(1));
    await waitFor(() => expect(fake.views).toHaveLength(1));

    // Exactly one resolution, for the window's cluster and the selected pod.
    expect(fake.calls).toEqual([{ clusterId: "prod-eu-west", namespace: POD.namespace, pod: POD.name }]);

    // The exec tab: terminal kind, bottom zone, exec target key with enum "sh".
    const views = fake.views as View[];
    expect(views).toHaveLength(1);
    const activity = views[0].activity;
    expect(activity.kind).toBe("terminal");
    expect(activity.zone).toBe("bottom");
    expect(activity.clusterId).toBe("prod-eu-west");
    expect(activity.namespace).toBe(POD.namespace);
    const target = parseExecTarget(activity.target);
    expect(target).toEqual({ namespace: POD.namespace, pod: POD.name, container: "app", shell: "sh" });
    // R3: the shell ENUM is "sh" — "/bin/sh" is only the argv, never the enum.
    expect(DEFAULT_EXEC_SHELL).toBe("sh");
    expect(target?.shell).toBe(DEFAULT_EXEC_SHELL);
    expect(tabsIn("bottom")[0].textContent).toContain(`Terminal · ${POD.name} · app`);
    // No picker for a single main container (direct open, design §4.2).
    expect(screen.queryByTestId("pod-exec-picker")).toBeNull();
  });

  it("s on an init-only pod shows the R5 notice and creates no exec tab", async () => {
    fake.result = {
      containers: [{ name: "init-db", kind: "init", restartCount: 0 }],
      defaultContainer: null,
    } satisfies PodContainers;
    render(<App />);
    await connectTo("prod-eu-west");
    selectPod();
    press("s");

    const picker = await screen.findByTestId("pod-exec-picker");
    expect(within(picker).getByRole("status").textContent).toBe(R5_NOTICE);
    const open = within(picker).getByRole("button", { name: "Open shell" }) as HTMLButtonElement;
    expect(open.disabled).toBe(true);
    expect(fake.calls).toEqual([{ clusterId: "prod-eu-west", namespace: POD.namespace, pod: POD.name }]);
    // No exec tab was created (and none can be: Open shell is disabled).
    expect(fake.views).toHaveLength(0);
    expect(tabsIn("bottom")).toHaveLength(0);
  });
});
