/**
 * CS-07-2 acceptance — settings wired into the shell
 * (openspec/changes/cs-07-settings/design.md §4.3): load on mount, live
 * apply of `config-changed` broadcasts (two-way, other windows), Ctrl+,
 * opens the Settings panel, density toggle persists, and the delete confirm
 * follows `confirm.typedDelete` (DECISIONS #40). Planner-owned — READ-ONLY
 * for implementers.
 *
 * The settings adapter, `watchPods` / `describePod` and the mutation adapter
 * are controllable fakes; the rest runs in fixture mode (as
 * App.mutation.test.tsx).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "./App";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "./lib/api";
import type { PodRow_Serialize as PodRow } from "./lib/bindings";
import type { MutationAccess, MutationPlan, PrepareArgs } from "./lib/mutation/mutation";
import type { SettingKey, SettingsPatch, SettingsSnapshot } from "./lib/settings/settings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "./lib/mock-data";

// PRINCIPLES C1 lint bans hex string literals; test colours are built here.
const hex = (digits: string): string => `#${digits}`;

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type Listener = (snapshot: SettingsSnapshot, keys: SettingKey[]) => void;

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  prepares: [] as unknown[],
  gets: 0,
  sets: [] as unknown[],
  snapshot: null as unknown,
  listener: null as unknown,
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
    describePod: async (_clusterId: string, namespace: string, pod: string): Promise<PodDescribe> => ({
      ...structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]),
      name: pod,
      namespace,
    }),
  };
});

vi.mock("./lib/mutation/mutation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/mutation/mutation")>();
  return {
    ...actual,
    mutationAccess: async (): Promise<MutationAccess> => ({
      delete: "allowed",
      scale: "notApplicable",
      restart: "notApplicable",
    }),
    prepareMutation: async (args: PrepareArgs): Promise<MutationPlan> => {
      fake.prepares.push(args);
      return {
        confirmId: `c-${fake.prepares.length}`,
        action: args.action,
        kind: "Pod",
        namespace: args.target.namespace ?? "",
        name: args.target.name,
        controller: null,
        currentReplicas: null,
        terminating: false,
        expiresInSecs: 120,
      };
    },
  };
});

vi.mock("./lib/settings/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./lib/settings/settings")>();
  return {
    ...actual,
    getSettings: async (): Promise<SettingsSnapshot> => {
      fake.gets += 1;
      return structuredClone(fake.snapshot as SettingsSnapshot);
    },
    setSettings: async (patch: SettingsPatch): Promise<SettingsSnapshot> => {
      fake.sets.push(patch);
      const cur = fake.snapshot as SettingsSnapshot;
      const values = { ...cur.values };
      if (patch.workbenchTheme != null) values.workbenchTheme = patch.workbenchTheme;
      if (patch.tableDensity != null) values.tableDensity = patch.tableDensity;
      if (patch.confirmTypedDelete != null) values.confirmTypedDelete = patch.confirmTypedDelete;
      fake.snapshot = { ...cur, values };
      return structuredClone(fake.snapshot as SettingsSnapshot);
    },
    onSettingsChanged: async (listener: Listener) => {
      fake.listener = listener;
      return () => {
        if (fake.listener === listener) fake.listener = null;
      };
    },
  };
});

const subs = () => fake.subs as Sub[];
const lastSub = () => subs()[subs().length - 1];
const POD = MOCK_PODS[1];
const zone = (z: "main" | "bottom" | "right") => screen.getByTestId(`zone-${z}`);
const grid = () => within(zone("main")).getByTestId("pods-scroll");
/** CS-34-1b (IA-34-1b-b): Delete lives in the inspector overflow menu; open it first. */
async function openInspectorMenu() {
  if (within(zone("right")).queryByRole("menu") === null) {
    fireEvent.click(await within(zone("right")).findByTestId("inspector-menu"));
  }
}
const html = () => document.documentElement;

// CS-26-0b integrity-ack: the wire shape gains 3 booleans (spread so this file type-checks before and after `just gen-types`).
const PIN_DEFAULTS = { workbenchSideBarPinned: true, workbenchPanelPinned: true, workbenchAuxBarPinned: true, terminalWindowsShell: "powershell" as const, inspectorPodLayout: "sections" as const, inspectorRememberCollapsed: true, inspectorWidth: 400, inspectorServiceEndpoints: true, inspectorSectionShortcuts: false, inspectorPodRawJson: false, inspectorKeepDeletedSnapshot: true, tableSortCycle: "threeState" as const, tableConfirmTypeThreshold: 10, tableHiddenRowsOnFilter: "unselect" as const, tableRowMenuHover: "hover" as const };

function snapshot(values: Partial<SettingsSnapshot["values"]> = {}): SettingsSnapshot {
  return {
    values: { workbenchTheme: "auto", tableDensity: "compact", confirmTypedDelete: true, windowOnClusterSwitch: "newWindow", workbenchGroupColors: {}, ...PIN_DEFAULTS, ...values },
    modified: [],
    warnings: [],
    writable: true,
  };
}

/** Simulate a `config-changed` broadcast from ANOTHER window. */
function broadcast(s: SettingsSnapshot, keys: SettingKey[]) {
  const l = fake.listener as Listener | null;
  if (l === null) throw new Error("App is not listening to settings changes");
  fake.snapshot = s;
  act(() => l(structuredClone(s), keys));
}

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

async function connectedPods() {
  render(<App />);
  fireEvent.change(await screen.findByTestId("context-picker"), { target: { value: "prod-eu-west" } });
  await waitFor(() => expect(subs()).toHaveLength(1));
  sync(lastSub(), [POD, MOCK_PODS[2]]);
  await waitFor(() => expect(fake.listener).not.toBeNull());
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.prepares.length = 0;
  fake.sets.length = 0;
  fake.gets = 0;
  fake.listener = null;
  fake.snapshot = snapshot();
  html().removeAttribute("data-theme");
});

describe("App — settings (CS-07)", () => {
  it("loads settings once on mount and applies theme + density", async () => {
    fake.snapshot = snapshot({ workbenchTheme: "k8x-light", tableDensity: "comfortable" });
    await connectedPods();
    expect(fake.gets).toBe(1);
    await waitFor(() => expect(html().getAttribute("data-theme")).toBe("k8x-light"));
    await waitFor(() => expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("comfortable"));
    expect(screen.getByTestId("density-toggle").getAttribute("aria-pressed")).toBe("true");
    expect(fake.sets).toEqual([]);
  });

  it("applies a config-changed broadcast from another window live", async () => {
    await connectedPods();
    await waitFor(() => expect(html().getAttribute("data-theme")).toBe("k8x-dark"));
    broadcast(snapshot({ workbenchTheme: "k8x-light", tableDensity: "comfortable" }), [
      "workbench.theme",
      "table.density",
    ]);
    expect(html().getAttribute("data-theme")).toBe("k8x-light");
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("comfortable");
    expect(fake.sets).toEqual([]);
  });

  it("Ctrl+, opens the Settings panel; a change is saved and applied; Escape closes it", async () => {
    await connectedPods();
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    const panel = await screen.findByTestId("settings-panel");
    fireEvent.change(within(panel).getByLabelText("Theme"), { target: { value: "k8x-light" } });
    await waitFor(() => expect(fake.sets).toEqual([{ workbenchTheme: "k8x-light" }]));
    await waitFor(() => expect(html().getAttribute("data-theme")).toBe("k8x-light"));
    fireEvent.keyDown(panel, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("settings-panel")).toBeNull());
  });

  it("the density toggle applies at once and persists the setting", async () => {
    await connectedPods();
    fireEvent.click(screen.getByTestId("density-toggle"));
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("comfortable");
    await waitFor(() => expect(fake.sets).toEqual([{ tableDensity: "comfortable" }]));
  });

  it("delete confirm follows confirm.typedDelete live (DECISIONS #40)", async () => {
    await connectedPods();
    broadcast(snapshot({ confirmTypedDelete: false }), ["confirm.typedDelete"]);
    fireEvent.click(within(zone("main")).getByText(POD.name));
    fireEvent.keyDown(grid(), { key: "Enter" });
    await openInspectorMenu();
    const del = (await within(zone("right")).findByTestId("resource-action-delete")) as HTMLButtonElement;
    await waitFor(() => expect(del.disabled).toBe(false));
    fireEvent.click(del);
    const dialog = await screen.findByTestId("mutation-dialog");
    await within(dialog).findByTestId("mutation-summary");
    expect(fake.prepares).toHaveLength(1);
    expect(within(dialog).queryByTestId("mutation-confirm-phrase")).toBeNull();
    await waitFor(() =>
      expect((within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement).disabled).toBe(false),
    );
  });
});

// ---- CS-26-3: workbench.groupColors applied live (R-26-3) -------------------
describe("App — tab colours (CS-26)", () => {
  const prop = (id: string) => html().style.getPropertyValue(`--color-group-${id}`);
  afterEach(() => {
    html().removeAttribute("style");
  });

  it("applies the loaded overrides and follows config-changed broadcasts", async () => {
    fake.snapshot = snapshot({ workbenchGroupColors: { workloads: hex("112233") } });
    await connectedPods();
    await waitFor(() => expect(prop("workloads")).toBe(hex("112233")));
    expect(prop("network")).toBe("");

    broadcast(snapshot({ workbenchGroupColors: { network: hex("445566") } }), ["workbench.groupColors"]);
    await waitFor(() => expect(prop("network")).toBe(hex("445566")));
    expect(prop("workloads")).toBe("");

    broadcast(snapshot(), ["workbench.groupColors"]);
    await waitFor(() => expect(prop("network")).toBe(""));
  });
});
