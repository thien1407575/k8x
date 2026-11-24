/**
 * CS-07-2 implementer tests — App settings wiring beyond the frozen
 * acceptance tests (`App.settings.test.tsx`, planner, READ-ONLY):
 * - design-review R6: a density-toggle write failure while the panel is
 *   CLOSED shows a transient statusbar notice "Settings not saved" and the
 *   in-memory value stays applied for this session (supersedes the D13
 *   revert wording — the review ruling is later and explicit);
 * - ui-ux §5: focus returns to the pre-open owner when the panel closes;
 * - feature.md B52 (App half): a failed panel write shows the IpcError
 *   message as text and the next success clears it;
 * - ui-ux Q-U7 proposal: a stale error is cleared when the panel reopens.
 * Implementer-owned. Harness mirrors App.settings.test.tsx (fixture mode +
 * controllable settings/watch fakes).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../../App";
import type { PodDelta, WatchBatch, WatchPodsArgs } from "../../lib/api";
import type { PodRow_Serialize as PodRow } from "../../lib/bindings";
import type { SettingKey, SettingsPatch, SettingsSnapshot } from "../../lib/settings/settings";
import { MOCK_PODS } from "../../lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type Listener = (snapshot: SettingsSnapshot, keys: SettingKey[]) => void;

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  gets: 0,
  sets: [] as unknown[],
  snapshot: null as unknown,
  listener: null as unknown,
  setFails: false,
}));

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return {
    ...actual,
    watchPods: async (args: WatchPodsArgs, onBatch: (b: WatchBatch) => void) => {
      const sub: Sub = { args, onBatch, id: `w-${fake.subs.length + 1}`, seq: 0 };
      fake.subs.push(sub);
      return { subscriptionId: sub.id, unwatch: async () => undefined };
    },
  };
});

vi.mock("../../lib/settings/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/settings/settings")>();
  return {
    ...actual,
    getSettings: async (): Promise<SettingsSnapshot> => {
      fake.gets += 1;
      return structuredClone(fake.snapshot as SettingsSnapshot);
    },
    setSettings: async (patch: SettingsPatch): Promise<SettingsSnapshot> => {
      fake.sets.push(patch);
      if (fake.setFails) {
        throw { kind: "config", path: "C:/x/settings.json", message: "cannot write `C:/x/settings.json`" };
      }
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

async function openPanel() {
  fireEvent.keyDown(window, { key: ",", ctrlKey: true });
  return screen.findByTestId("settings-panel");
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.sets.length = 0;
  fake.gets = 0;
  fake.listener = null;
  fake.setFails = false;
  fake.snapshot = snapshot();
  document.documentElement.removeAttribute("data-theme");
});

describe("App — settings implementer (CS-07 R6 / focus / errors)", () => {
  it("R6: a failed density write keeps the value applied and shows 'Settings not saved' in the statusbar", async () => {
    await connectedPods();
    expect(screen.queryByTestId("settings-not-saved")).toBeNull();
    fake.setFails = true;
    fireEvent.click(screen.getByTestId("density-toggle"));
    // Optimistic switch stays (synchronous, D13) …
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("comfortable");
    // … the write is attempted …
    await waitFor(() => expect(fake.sets).toEqual([{ tableDensity: "comfortable" }]));
    // … and its failure surfaces as the transient statusbar notice (R6).
    const notice = await screen.findByTestId("settings-not-saved");
    expect(notice.textContent).toBe("Settings not saved");
    // The in-memory value stays applied for this session (R6 — no revert).
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("comfortable");
    expect(screen.getByTestId("density-toggle").getAttribute("aria-pressed")).toBe("true");
    // No panel is open — nothing else is shown.
    expect(screen.queryByTestId("settings-panel")).toBeNull();
  });

  it("focus returns to the pre-open owner when the panel closes", async () => {
    await connectedPods();
    const toggle = screen.getByTestId("density-toggle");
    toggle.focus();
    const panel = await openPanel();
    // The panel takes focus (Theme select) …
    await waitFor(() => expect(document.activeElement).toBe(within(panel).getByLabelText("Theme")));
    fireEvent.keyDown(panel, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("settings-panel")).toBeNull());
    // … and closing restores the owner (ui-ux §5, same as the cheat-sheet).
    expect(document.activeElement).toBe(toggle);
  });

  it("B52: a failed panel write shows the IpcError message; the next success clears it", async () => {
    await connectedPods();
    const panel = await openPanel();
    fake.setFails = true;
    fireEvent.change(within(panel).getByLabelText("Theme"), { target: { value: "k8x-light" } });
    const error = await within(panel).findByTestId("settings-error");
    expect(error.textContent).toBe("cannot write `C:/x/settings.json`");
    fake.setFails = false;
    fireEvent.change(within(panel).getByLabelText("Theme"), { target: { value: "k8x-dark" } });
    await waitFor(() => expect(within(panel).queryByTestId("settings-error")).toBeNull());
    await waitFor(() => expect(document.documentElement.getAttribute("data-theme")).toBe("k8x-dark"));
  });

  it("Q-U7: a stale write error is cleared when the panel reopens", async () => {
    await connectedPods();
    const panel = await openPanel();
    fake.setFails = true;
    fireEvent.change(within(panel).getByLabelText("Theme"), { target: { value: "k8x-light" } });
    await within(panel).findByTestId("settings-error");
    fireEvent.keyDown(panel, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("settings-panel")).toBeNull());
    fake.setFails = false;
    const reopened = await openPanel();
    expect(within(reopened).queryByTestId("settings-error")).toBeNull();
  });
});
