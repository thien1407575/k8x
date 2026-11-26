/**
 * CS-08a acceptance tests — row selection + letter keys wired into the shell
 * and the `inspector` activity (openspec/changes/cs-08a-row-keys-describe/
 * design.md §"App wiring"; ui-shell §3/§6.3, UXR-5, UXR-1).
 *
 * `watchPods`, `describePod`, `startLogs` and `podContainers` are
 * controllable fakes; the rest runs in fixture mode (as App.logs.test.tsx).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import { setSettings as seedSettings } from "./lib/settings/settings";
import type { PodDelta, PodDescribe, StartLogsArgs, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  logs: [] as unknown[],
  describes: [] as string[],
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
    podContainers: async () => ({
      containers: [{ name: "app", kind: "main", restartCount: 0 }],
      defaultContainer: "app",
    }),
    startLogs: async (args: StartLogsArgs) => {
      fake.logs.push(args);
      return { sessionId: `l-${fake.logs.length}`, stop: async () => undefined };
    },
    describePod: async (clusterId: string, namespace: string, pod: string): Promise<PodDescribe> => {
      fake.describes.push(`${clusterId}:${namespace}:${pod}`);
      return {
        ...structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]),
        name: pod,
        namespace,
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
const INSPECTOR_TITLE = new RegExp(`Inspector · pod/${POD.name}`);

const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
// An empty/hidden zone is ABSENT from the DOM (CS-18a B93) — absent = no tabs.
// CS-46 integrity-ack: the right zone also holds the inspector's own frame tablist (role=tab),
// so the zone's tabs are the ones inside its tab STRIP only.
const tabsIn = (z: "main" | "bottom" | "right") => {
  const el = screen.queryByTestId(`zone-${z}`);
  const strip = el === null ? null : within(el).queryByTestId(`tabstrip-${z}`);
  return strip === null ? [] : within(strip).queryAllByRole("tab");
};
const grid = () => within(zone("main")).getByTestId("pods-scroll");
const press = (key: string, mods: Record<string, boolean> = {}) => fireEvent.keyDown(grid(), { key, ...mods });

async function connectTo(name: string) {
  const before = subs().length;
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: name } });
  await waitFor(() => expect(subs().length).toBe(before + 1));
  sync(lastSub(), [POD, OTHER]);
  await screen.findByText(POD.name);
}

// cs-41 integrity-ack I-2: inspector prefetch adds warm-up describe calls once
// rows sync. Tests take a baseline after prefetch has settled and assert only on
// the calls made after it (open/retarget behaviour), never on the warm-up.
let base = 0;
const calls = () => fake.describes.slice(base);
async function settlePrefetch() {
  let last = -1;
  for (let i = 0; i < 50 && (fake.describes.length !== last || i < 3); i++) {
    last = fake.describes.length;
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });
  }
  base = fake.describes.length;
}

/** Click the pod row → selected + grid focused. */
function selectPod(pod: PodRow = POD) {
  fireEvent.click(within(zone("main")).getByText(pod.name));
  expect(screen.getByTestId(`pod-row-${pod.name}`).getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(grid());
}

/** Keyboard selection (focus grid + ArrowDown until the pod row is selected).
 *  cs-21 (planner edit): with `openOnClick` a CLICK also opens the inspector, so
 *  pins that assert an EMPTY right zone select by keyboard instead. */
function selectPodByKeyboard(pod: PodRow = POD) {
  grid().focus();
  for (let i = 0; i < 4; i++) {
    if (screen.getByTestId(`pod-row-${pod.name}`).getAttribute("aria-selected") === "true") break;
    press("ArrowDown");
  }
  expect(screen.getByTestId(`pod-row-${pod.name}`).getAttribute("aria-selected")).toBe("true");
  expect(document.activeElement).toBe(grid());
}

beforeEach(() => {
  // evolved by cs-23 (23-4f): this test predates per-window clusters; pin the keepTabs policy (switch in place) it was written for.
  void seedSettings({ windowOnClusterSwitch: "keepTabs" });
  fake.subs.length = 0;
  fake.logs.length = 0;
  fake.describes.length = 0;
  base = 0;
});

describe("App — row keys + inspector (CS-08a)", () => {
  it("the pods grid is keyboard-selectable (↑↓)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    grid().focus();
    press("ArrowDown");
    expect(document.querySelectorAll('tr[aria-selected="true"]')).toHaveLength(1);
  });

  it("Enter opens a pinned inspector tab in the right zone and keeps focus on the table", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await settlePrefetch();
    selectPod();
    press("Enter");
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    const tab = tabsIn("right")[0];
    expect(tab.textContent).toMatch(INSPECTOR_TITLE);
    expect(tab.getAttribute("aria-selected")).toBe("true");
    await waitFor(() => expect(calls()).toEqual([`prod-eu-west:${POD.namespace}:${POD.name}`]));
    expect(await within(zone("right")).findByTestId("inspector-status")).toBeTruthy();
    expect(document.activeElement).toBe(grid());
    // the pods table stays live in main (the inspector never steals it)
    expect(within(zone("main")).getByTestId("pods-view")).toBeTruthy();
    expect(subs()).toHaveLength(1);
  });

  it("d opens (or re-focuses) the same inspector tab and moves focus into it", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    selectPod();
    press("Enter");
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    grid().focus();
    press("d");
    await waitFor(() => expect(document.activeElement).toBe(within(zone("right")).getByTestId("inspector-view")));
    expect(tabsIn("right")).toHaveLength(1);
  });

  it("l opens the logs of the selected pod in the bottom zone (same as the Logs button)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    selectPod();
    press("l");
    await waitFor(() => expect(tabsIn("bottom")).toHaveLength(1));
    expect(tabsIn("bottom")[0].textContent).toContain(`Logs · pod/${POD.name}`);
    await waitFor(() => expect(fake.logs).toHaveLength(1));
    expect(fake.logs[0]).toMatchObject({ clusterId: "prod-eu-west", namespace: POD.namespace, pod: POD.name });
  });

  // evolved by cs-10b (ruling): `s` opens resource.shell — the "not available yet"
  // hint disappears (design §4.2); `y` keeps the hint (CS-09 adds it).
  // evolved by cs-11 (planner edit, design §4.2): Shift+F now opens
  // resource.portForward (App passes `rowActions.portForward`), so its hint
  // assertion moved to the positive test below.
  // evolved by cs-09 (planner edit, design §4.2/§4.3): `y` now opens
  // resource.editYaml — a `yaml` tab in the main zone for the selected pod
  // (fixture mode: the mock manifest view); the "not available yet" hint is
  // gone in App (PodsTable alone keeps it, PodsTable.select.test.tsx).
  // evolved by cs-21 (planner edit): selects by keyboard (a click now opens the inspector, R1).
  it("y opens a YAML tab for the selected pod in the main zone", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    selectPodByKeyboard();
    press("y");
    await waitFor(() =>
      expect(tabsIn("main").some((t) => t.textContent?.includes(`YAML · pod/${POD.name}`))).toBe(true),
    );
    const editor = await screen.findByTestId("manifest-editor");
    await waitFor(() =>
      expect((within(editor).getByTestId("manifest-text") as HTMLTextAreaElement).value).toContain(POD.name),
    );
    expect(screen.queryByText("YAML (y) is not available yet")).toBeNull();
    expect(tabsIn("right")).toHaveLength(0);
    expect(tabsIn("bottom")).toHaveLength(0);
    expect(fake.logs).toHaveLength(0);
  });

  // cs-11 (planner, design §4.2/§4.3): Shift+F → resource.portForward opens the
  // port-forward dialog for the selected pod; nothing is forwarded until the
  // user confirms, and no tab opens.
  // evolved by cs-21 (planner edit): selects by keyboard (a click now opens the inspector, R1).
  it("Shift+F opens the port-forward dialog for the selected pod", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    selectPodByKeyboard();
    press("F", { shiftKey: true });
    const dialog = await screen.findByTestId("port-forward-dialog");
    expect(dialog.textContent).toContain(POD.name);
    expect(screen.queryByText("Port forward (Shift+F) is not available yet")).toBeNull();
    expect(tabsIn("right")).toHaveLength(0);
    expect(tabsIn("bottom")).toHaveLength(0);
    expect(fake.logs).toHaveLength(0);
  });

  // evolved by cs-21 (planner edit): selects by keyboard (a click now opens the inspector, R1).
  it("no destructive or chord key does anything on a selected row", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await settlePrefetch();
    selectPodByKeyboard();
    for (const [key, mods] of [
      ["Delete", {}],
      ["d", { ctrlKey: true }],
      ["k", { ctrlKey: true }],
      ["g", {}],
    ] as const) {
      press(key, mods);
    }
    expect(tabsIn("right")).toHaveLength(0);
    expect(tabsIn("bottom")).toHaveLength(0);
    expect(calls()).toHaveLength(0);
  });

  // cs-21 21-2a.1 (R1, Opus): App passes `openOnClick` to PodsTable.
  it("clicking a pod row opens the inspector in the right zone; clicking it again does not add a tab", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    expect(tabsIn("right")).toHaveLength(0);
    await settlePrefetch();
    selectPod();
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    expect(tabsIn("right")[0].textContent).toMatch(INSPECTOR_TITLE);
    expect(tabsIn("right")[0].getAttribute("aria-selected")).toBe("true");
    fireEvent.click(within(zone("main")).getByText(POD.name));
    await act(async () => {});
    expect(tabsIn("right")).toHaveLength(1);
    expect(calls()).toEqual([`prod-eu-west:${POD.namespace}:${POD.name}`]);
  });

  it("/ and r still work while the grid has focus (tableFocus)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    selectPod();
    press("/");
    expect(document.activeElement).toBe(screen.getByTestId("filter-input"));
    grid().focus();
    press("r");
    await waitFor(() => expect(subs()).toHaveLength(2));
  });

  it("an inspector tab of another cluster turns stale after a context switch (data kind)", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await settlePrefetch();
    selectPod();
    press("Enter");
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    await waitFor(() => expect(calls()).toEqual([`prod-eu-west:${POD.namespace}:${POD.name}`]));
    await connectTo("kind-k8x-test");
    await settlePrefetch(); // the new cluster may warm its own pods; the stale tab must add nothing
    const tab = screen.getByRole("tab", { name: INSPECTOR_TITLE });
    expect(within(tab).getByTestId("tab-context").textContent).toBe("prod-eu-west");
    expect(within(tab).getByTestId("tab-stale")).toBeTruthy();
    fireEvent.click(tab);
    expect(await within(zone("right")).findByTestId("stale-tab")).toBeTruthy();
    expect(within(zone("right")).queryByTestId("inspector-view")).toBeNull();
    // flush pending work WITHOUT moving the baseline taken before the click
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await new Promise((res) => setTimeout(res, 0));
      });
    }
    expect(calls()).toHaveLength(0);
  });
});

// cs-21 21-2a.1 (R3, Opus): while an inspector panel is open, arrows retarget it
// after a 150 ms debounce; with no panel open arrows never open one.
describe("App — arrow retarget of the open inspector (cs-21 R3)", () => {
  const THIRD = MOCK_PODS[3];
  const names = () => screen.getAllByTestId(/^pod-row-/).map((el) => (el.getAttribute("data-testid") ?? "").slice(8));
  const rightTabs = () => tabsIn("right").map((t) => t.textContent ?? "");

  async function openOnFirstOfThree() {
    render(<App />);
    await connectTo("prod-eu-west");
    sync(lastSub(), [POD, OTHER, THIRD]);
    await screen.findByText(THIRD.name);
    const order = names();
    await settlePrefetch();
    fireEvent.click(within(zone("main")).getByText(order[0]));
    await waitFor(() => expect(tabsIn("right")).toHaveLength(1));
    await waitFor(() => expect(calls()).toHaveLength(1));
    return order;
  }

  // Fake timers are switched on AFTER setup (waitFor would hang under them).
  it("no retarget at 149 ms, retargets at 150 ms (panel remounts on the new target)", async () => {
    const order = await openOnFirstOfThree();
    vi.useFakeTimers();
    try {
      press("ArrowDown");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(149);
      });
      expect(calls()).toHaveLength(1);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(calls()).toHaveLength(2);
      expect(calls()[1].endsWith(`:${order[1]}`)).toBe(true);
      expect(rightTabs().some((t) => t.includes(`pod/${order[1]}`))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("rapid moves retarget only to the last target", async () => {
    const order = await openOnFirstOfThree();
    vi.useFakeTimers();
    try {
      press("ArrowDown");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      press("ArrowDown");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(50);
      });
      press("ArrowUp");
      await act(async () => {
        await vi.advanceTimersByTimeAsync(200);
      });
      expect(calls()).toHaveLength(2);
      expect(calls()[1].endsWith(`:${order[1]}`)).toBe(true);
      expect(calls().some((d) => d.endsWith(`:${order[2]}`))).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // Guard (already green before 21-2a.5): arrows alone never open a panel.
  it("with no panel open, arrows do not open one", async () => {
    render(<App />);
    await connectTo("prod-eu-west");
    await settlePrefetch();
    selectPodByKeyboard();
    press("ArrowDown");
    vi.useFakeTimers();
    try {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(400);
      });
      expect(tabsIn("right")).toHaveLength(0);
      expect(calls()).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
