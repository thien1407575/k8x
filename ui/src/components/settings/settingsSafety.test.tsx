/**
 * CS-07-2 implementer tests — security review 07-2 (Zone C) round 2,
 * spec-owner rulings M1 / M2 / L1 (typed-delete must fail safe):
 * - M1 (G4): the effective typed-delete gate is captured ONCE when the
 *   mutation flow opens and frozen in `mutationFlow`; a `config-changed`
 *   broadcast setting `confirm.typedDelete` false while a Delete dialog is
 *   open must NOT enable Confirm without typing — the change applies to the
 *   NEXT dialog only;
 * - M2: effective value = `values.confirmTypedDelete || !writable` — a
 *   read-only snapshot (e.g. `newerVersion`) always requires typing `delete`;
 * - force delete always requires typing `force delete` (regression guard,
 *   DECISIONS #40 (3) — unchanged);
 * - L1: `getSettings` results are ordered by a monotonic request counter —
 *   a stale mount load / openSettings refetch never overwrites a newer
 *   snapshot applied by a write or a broadcast (nor a newer fetch).
 * Implementer-owned. Harness mirrors App.settings.test.tsx (fixture mode +
 * controllable settings/watch/mutation fakes; `getSettings` can be held
 * pending to drive the fetch races).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import App from "../../App";
import type { PodDelta, PodDescribe, WatchBatch, WatchPodsArgs } from "../../lib/api";
import type { PodRow_Serialize as PodRow } from "../../lib/bindings";
import type { MutationAccess, MutationPlan, PrepareArgs } from "../../lib/mutation/mutation";
import type { SettingKey, SettingsPatch, SettingsSnapshot } from "../../lib/settings/settings";
import { MOCK_POD_DESCRIBE, MOCK_PODS } from "../../lib/mock-data";

type Sub = { args: WatchPodsArgs; onBatch: (b: WatchBatch) => void; id: string; seq: number };
type Listener = (snapshot: SettingsSnapshot, keys: SettingKey[]) => void;

const fake = vi.hoisted(() => ({
  subs: [] as unknown[],
  prepares: [] as unknown[],
  gets: 0,
  sets: [] as unknown[],
  snapshot: null as unknown,
  listener: null as unknown,
  /** When true, `getSettings` stays pending until `resolveGet` releases it. */
  manualGets: false,
  pendingGets: [] as unknown[],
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
    describePod: async (_clusterId: string, namespace: string, pod: string): Promise<PodDescribe> => ({
      ...structuredClone(MOCK_POD_DESCRIBE["checkout-api-7d9f8b6c4-x2k9p"]),
      name: pod,
      namespace,
    }),
  };
});

vi.mock("../../lib/mutation/mutation", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/mutation/mutation")>();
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

vi.mock("../../lib/settings/settings", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/settings/settings")>();
  return {
    ...actual,
    getSettings: (): Promise<SettingsSnapshot> => {
      fake.gets += 1;
      if (fake.manualGets) {
        return new Promise<SettingsSnapshot>((resolve) => {
          fake.pendingGets.push(resolve);
        });
      }
      return Promise.resolve(structuredClone(fake.snapshot as SettingsSnapshot));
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

/** Release one held `getSettings` call with the given (possibly stale) result. */
async function resolveGet(index: number, s: SettingsSnapshot): Promise<void> {
  const resolve = fake.pendingGets[index] as ((s: SettingsSnapshot) => void) | undefined;
  if (resolve === undefined) throw new Error("no pending getSettings to resolve");
  await act(async () => {
    resolve(structuredClone(s));
  });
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

const confirmButton = (dialog: HTMLElement) =>
  within(dialog).getByTestId("mutation-confirm") as HTMLButtonElement;

/** Inspector Delete… → the prepared confirm dialog (as App.settings B48). */
async function openDeleteDialog(): Promise<HTMLElement> {
  fireEvent.click(within(zone("main")).getByText(POD.name));
  fireEvent.keyDown(grid(), { key: "Enter" });
  return clickDelete();
}

/** The inspector stays open across dialog close — reopen from its button. */
async function clickDelete(): Promise<HTMLElement> {
  await openInspectorMenu();
  const del = (await within(zone("right")).findByTestId("resource-action-delete")) as HTMLButtonElement;
  await waitFor(() => expect(del.disabled).toBe(false));
  fireEvent.click(del);
  const dialog = await screen.findByTestId("mutation-dialog");
  await within(dialog).findByTestId("mutation-summary");
  return dialog;
}

beforeEach(() => {
  fake.subs.length = 0;
  fake.prepares.length = 0;
  fake.sets.length = 0;
  fake.gets = 0;
  fake.listener = null;
  fake.snapshot = snapshot();
  fake.manualGets = false;
  fake.pendingGets.length = 0;
  html().removeAttribute("data-theme");
});

describe("App — typed-delete fail-safe (CS-07 security review 07-2 M1/M2)", () => {
  it("M1: a broadcast cannot unlock an OPEN Delete dialog — the gate is frozen at flow open", async () => {
    await connectedPods();
    const dialog = await openDeleteDialog();
    // Default setting ON: the phrase field gates Confirm.
    expect(within(dialog).getByTestId("mutation-confirm-phrase")).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);
    // Another window turns typed delete OFF while this dialog is open.
    broadcast(snapshot({ confirmTypedDelete: false }), ["confirm.typedDelete"]);
    // The open dialog keeps its frozen gate: phrase still required, Confirm
    // still disabled without typing (G4 — no silent unlock).
    expect(within(dialog).getByTestId("mutation-confirm-phrase")).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);
    fireEvent.change(within(dialog).getByTestId("mutation-confirm-phrase"), { target: { value: "delete" } });
    await waitFor(() => expect(confirmButton(dialog).disabled).toBe(false));
    // The change applies to the NEXT dialog only: close, reopen — no phrase.
    fireEvent.click(within(dialog).getByTestId("mutation-cancel"));
    await waitFor(() => expect(screen.queryByTestId("mutation-dialog")).toBeNull());
    const next = await clickDelete();
    expect(within(next).queryByTestId("mutation-confirm-phrase")).toBeNull();
    await waitFor(() => expect(confirmButton(next).disabled).toBe(false));
  });

  it("M2: a read-only snapshot (newerVersion) always requires typing 'delete'", async () => {
    fake.snapshot = {
      ...snapshot({ confirmTypedDelete: false }),
      writable: false,
      warnings: [{ kind: "newerVersion", found: 2 }],
    };
    await connectedPods();
    const dialog = await openDeleteDialog();
    // values.confirmTypedDelete is false but the store is read-only — the
    // effective gate stays ON (fail-safe: a file we cannot write must never
    // weaken the confirmation).
    const phrase = within(dialog).getByTestId("mutation-confirm-phrase");
    expect(phrase).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);
    fireEvent.change(phrase, { target: { value: "delete" } });
    await waitFor(() => expect(confirmButton(dialog).disabled).toBe(false));
  });

  it("force delete always requires typing 'force delete', even with typed delete off", async () => {
    fake.snapshot = snapshot({ confirmTypedDelete: false });
    await connectedPods();
    const dialog = await openDeleteDialog();
    // Plain delete: Confirm only (the setting is OFF and the store writable).
    expect(within(dialog).queryByTestId("mutation-confirm-phrase")).toBeNull();
    await waitFor(() => expect(confirmButton(dialog).disabled).toBe(false));
    // Force delete re-prepares and ALWAYS demands the phrase (DECISIONS #40).
    fireEvent.click(within(dialog).getByTestId("mutation-force"));
    await waitFor(() => expect(fake.prepares).toHaveLength(2));
    const phrase = await within(dialog).findByTestId("mutation-confirm-phrase");
    expect(within(dialog).getByLabelText("Type force delete to confirm")).toBeTruthy();
    expect(confirmButton(dialog).disabled).toBe(true);
    fireEvent.change(phrase, { target: { value: "force delete" } });
    await waitFor(() => expect(confirmButton(dialog).disabled).toBe(false));
  });
});

describe("App — settings fetch ordering (CS-07 security review 07-2 L1)", () => {
  it("L1: a stale mount load never overwrites a newer broadcast snapshot", async () => {
    fake.manualGets = true;
    fake.snapshot = snapshot({ workbenchTheme: "k8x-dark" });
    render(<App />);
    await waitFor(() => expect(fake.listener).not.toBeNull());
    expect(fake.gets).toBe(1); // the mount load is still in flight
    // A broadcast lands FIRST with the newer effective settings.
    broadcast(snapshot({ workbenchTheme: "k8x-light" }), ["workbench.theme"]);
    await waitFor(() => expect(html().getAttribute("data-theme")).toBe("k8x-light"));
    // The old mount fetch now resolves with its stale result — dropped.
    await resolveGet(0, snapshot({ workbenchTheme: "k8x-dark" }));
    expect(html().getAttribute("data-theme")).toBe("k8x-light");
  });

  it("L1: a stale openSettings refetch never overwrites a newer panel write", async () => {
    render(<App />);
    await waitFor(() => expect(fake.listener).not.toBeNull());
    await waitFor(() => expect(fake.gets).toBe(1)); // mount load applied
    // Reopen-time refetch is held pending (D12 hand-edit pick-up).
    fake.manualGets = true;
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    const panel = await screen.findByTestId("settings-panel");
    await waitFor(() => expect(fake.gets).toBe(2));
    expect(fake.pendingGets).toHaveLength(1);
    // While it is in flight the user writes a new theme in the panel.
    fireEvent.change(within(panel).getByLabelText("Theme"), { target: { value: "k8x-light" } });
    await waitFor(() => expect(html().getAttribute("data-theme")).toBe("k8x-light"));
    // The refetch resolves with the pre-write file state — dropped.
    await resolveGet(0, snapshot({ workbenchTheme: "k8x-dark" }));
    expect(html().getAttribute("data-theme")).toBe("k8x-light");
  });

  it("L1: of two in-flight fetches only the newest request may apply", async () => {
    fake.manualGets = true;
    fake.snapshot = snapshot({ workbenchTheme: "k8x-dark" });
    render(<App />);
    await waitFor(() => expect(fake.gets).toBe(1)); // mount load pending
    fireEvent.keyDown(window, { key: ",", ctrlKey: true });
    await screen.findByTestId("settings-panel");
    await waitFor(() => expect(fake.gets).toBe(2)); // openSettings refetch pending
    expect(fake.pendingGets).toHaveLength(2);
    // The NEWER request resolves first and applies …
    await resolveGet(1, snapshot({ workbenchTheme: "k8x-light" }));
    await waitFor(() => expect(html().getAttribute("data-theme")).toBe("k8x-light"));
    // … the older mount load resolving afterwards must not clobber it.
    await resolveGet(0, snapshot({ workbenchTheme: "k8x-dark" }));
    expect(html().getAttribute("data-theme")).toBe("k8x-light");
  });
});