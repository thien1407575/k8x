/**
 * CS-07-2 acceptance — settings IPC adapter + pure helpers
 * (openspec/changes/cs-07-settings/design.md §4.1). Planner-owned —
 * READ-ONLY for implementers. Tauri mode is simulated with
 * `window.__TAURI_INTERNALS__` + a recording `../bindings` fake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  calls: [] as Array<{ cmd: string; args: unknown[] }>,
  reply: { status: "ok", data: null } as unknown,
  listeners: [] as Array<(e: { payload: unknown }) => void>,
  unlistened: 0,
}));

vi.mock("../bindings", () => ({
  commands: {
    configGet: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "get", args });
      return fake.reply;
    },
    configSet: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "set", args });
      return fake.reply;
    },
    configReset: async (...args: unknown[]) => {
      fake.calls.push({ cmd: "reset", args });
      return fake.reply;
    },
  },
  events: {
    watchBatch: { listen: async () => () => undefined },
    clusterConnectProgress: { listen: async () => () => undefined },
    configChanged: {
      listen: async (cb: (e: { payload: unknown }) => void) => {
        fake.listeners.push(cb);
        return () => {
          fake.unlistened += 1;
        };
      },
    },
  },
}));

import {
  DEFAULT_SETTINGS,
  SETTINGS_EMPTY_PATCH,
  SETTING_KEYS,
  SETTING_LABELS,
  defaultSnapshot,
  getSettings,
  isSettingsSnapshot,
  onSettingsChanged,
  resetMockSettings,
  resetSettings,
  setSettings,
  warningText,
  weakensSafety,
  type SettingKey,
  type SettingsSnapshot,
} from "./settings";

// PRINCIPLES C1 lint bans hex string literals; test colours are built here.
const hex = (digits: string): string => `#${digits}`;

// CS-26-0b: the three panel-pin booleans (default true). Kept as a loose const so the file type-checks before and after `just gen-types`.
const PINS = { workbenchSideBarPinned: true, workbenchPanelPinned: true, workbenchAuxBarPinned: true };
// CS-34-2 integrity-ack: the seven inspector.* defaults (wire shape grows from 9 to 16 keys).
const INSPECTOR = { inspectorPodLayout: "sections" as const, inspectorRememberCollapsed: true, inspectorWidth: 400, inspectorServiceEndpoints: true, inspectorSectionShortcuts: false, inspectorPodRawJson: false, inspectorKeepDeletedSnapshot: true };
// CS-35-7a integrity-ack: the 4 table.* defaults (Superseded by CS-35: settings key count 16 -> 20).
const TABLE = {
  tableSortCycle: "threeState",
  tableConfirmTypeThreshold: 10,
  tableHiddenRowsOnFilter: "unselect",
  tableRowMenuHover: "hover",
} as const;
const PIN_KEYS = ["workbench.sideBar.pinned", "workbench.panel.pinned", "workbench.auxBar.pinned"];
// IA-26-0b-a (maintainer-approved): the pre-CS-26 five-key value set, built explicitly (DEFAULT_SETTINGS itself carries the pins).
const fiveKeyValues = (): Record<string, unknown> => {
  const v: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const k of Object.keys(PINS)) delete v[k];
  for (const k of Object.keys(INSPECTOR)) delete v[k];
  return v;
};
const asPatch = (p: Record<string, unknown>): Parameters<typeof setSettings>[0] => p as unknown as Parameters<typeof setSettings>[0];
const asKeys = (k: string[]): SettingKey[] => k as unknown as SettingKey[];

const snap = (over: Partial<SettingsSnapshot> = {}): SettingsSnapshot => ({ ...defaultSnapshot(), ...over });

beforeEach(() => {
  fake.calls.length = 0;
  fake.reply = { status: "ok", data: null };
  fake.listeners.length = 0;
  fake.unlistened = 0;
  resetMockSettings();
});

describe("constants + pure helpers", () => {
  it("defaults mirror Rust Settings::default and keys are the closed canonical set", () => {
    expect(DEFAULT_SETTINGS).toEqual({
      workbenchTheme: "auto",
      tableDensity: "compact",
      confirmTypedDelete: true,
      windowOnClusterSwitch: "newWindow",
      workbenchGroupColors: {},
      ...PINS,
      ...INSPECTOR,
      terminalWindowsShell: "powershell",
      ...TABLE,
    });
    expect([...SETTING_KEYS]).toEqual([
      "workbench.theme",
      "table.density",
      "confirm.typedDelete",
      "window.onClusterSwitch",
      "workbench.groupColors",
      "workbench.sideBar.pinned",
      "workbench.panel.pinned",
      "workbench.auxBar.pinned",
      "terminal.windowsShell",
      // CS-34-2 integrity-ack: the seven inspector.* keys are appended.
      "inspector.podLayout",
      "inspector.rememberCollapsed",
      "inspector.width",
      "inspector.serviceEndpoints",
      "inspector.sectionShortcuts",
      "inspector.podRawJson",
      "inspector.keepDeletedSnapshot",
      // CS-35-7a integrity-ack: the 4 table.* keys are appended.
      "table.sortCycle",
      "table.confirmTypeThreshold",
      "table.hiddenRowsOnFilter",
      "table.rowMenuHover",
    ]);
    expect(SETTING_LABELS["window.onClusterSwitch"]).toBe("On cluster switch");
    expect(SETTING_LABELS["confirm.typedDelete"]).toBe('Require typing "delete" to confirm deletes');
    const a = defaultSnapshot();
    a.values.tableDensity = "comfortable";
    expect(defaultSnapshot().values.tableDensity).toBe("compact");
  });

  it("weakensSafety is true only when typed delete is turned off", () => {
    expect(weakensSafety({ confirmTypedDelete: false })).toBe(true);
    expect(weakensSafety({ confirmTypedDelete: false, workbenchTheme: "auto" })).toBe(true);
    expect(weakensSafety({ confirmTypedDelete: true })).toBe(false);
    expect(weakensSafety({ confirmTypedDelete: null })).toBe(false);
    expect(weakensSafety({ tableDensity: "comfortable" })).toBe(false);
  });

  it("isSettingsSnapshot accepts exactly the wire shape", () => {
    expect(isSettingsSnapshot(defaultSnapshot())).toBe(true);
    expect(isSettingsSnapshot(snap({ values: { ...DEFAULT_SETTINGS, windowOnClusterSwitch: "keepTabs" } }))).toBe(true);
    expect(
      isSettingsSnapshot(
        snap({ modified: ["table.density"], warnings: [{ kind: "unknownKey", key: "x" }, { kind: "corrupt" }] }),
      ),
    ).toBe(true);
    const bad: unknown[] = [
      null,
      "x",
      {},
      { ...defaultSnapshot(), values: { ...DEFAULT_SETTINGS, workbenchTheme: "solarized" } },
      { ...defaultSnapshot(), values: { ...DEFAULT_SETTINGS, confirmTypedDelete: "no" } },
      { ...defaultSnapshot(), values: { ...DEFAULT_SETTINGS, tableDensity: "huge" } },
      { ...defaultSnapshot(), values: { ...DEFAULT_SETTINGS, windowOnClusterSwitch: "evil" } },
      { ...defaultSnapshot(), values: { workbenchTheme: "auto", tableDensity: "compact", confirmTypedDelete: true } },
      { ...defaultSnapshot(), values: { ...DEFAULT_SETTINGS, extra: 1 } },
      { ...defaultSnapshot(), modified: ["../../.kube/config"] },
      { ...defaultSnapshot(), writable: "yes" },
      { ...defaultSnapshot(), warnings: "none" },
    ];
    for (const b of bad) expect(isSettingsSnapshot(b), JSON.stringify(b)).toBe(false);
  });

  it("warningText renders every warning kind as plain text", () => {
    expect(warningText({ kind: "unknownKey", key: "editor.fontSize" })).toBe('Unknown setting "editor.fontSize" ignored');
    expect(warningText({ kind: "invalidValue", key: "table.density" })).toBe(
      "Invalid value for table.density — default used",
    );
    expect(warningText({ kind: "invalidVersion" })).toBe("settingsVersion is not a positive integer — treated as 1");
    expect(warningText({ kind: "corrupt" })).toBe(
      "settings.json is not valid JSONC — defaults in use; the next change backs it up to settings.json.bak",
    );
    expect(warningText({ kind: "tooLarge" })).toBe(
      "settings.json is larger than 256 KiB — defaults in use; the next change backs it up to settings.json.bak",
    );
    expect(warningText({ kind: "newerVersion", found: 3 })).toBe(
      "settings.json was written by a newer k8x (version 3) — settings are read-only",
    );
    expect(warningText({ kind: "untrusted" })).toBe(
      "settings.json is a link or writable by other users — ignored, defaults in use; settings are read-only",
    );
    expect(warningText({ kind: "noDirectory" })).toBe(
      "No per-user settings folder — defaults in use; changes are not saved",
    );
  });
});

describe("mock mode", () => {
  it("serves an in-memory store, notifies listeners, never calls IPC", async () => {
    await expect(getSettings()).resolves.toEqual(defaultSnapshot());
    const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
    const stop = await onSettingsChanged((s, k) => seen.push([s, k]));
    const after = await setSettings({ tableDensity: "comfortable", confirmTypedDelete: false });
    expect(after.values).toEqual({ workbenchTheme: "auto", tableDensity: "comfortable", confirmTypedDelete: false, windowOnClusterSwitch: "newWindow", workbenchGroupColors: {}, terminalWindowsShell: "powershell", ...PINS, ...INSPECTOR, ...TABLE });
    expect(after.modified).toEqual(["table.density", "confirm.typedDelete"]);
    expect(seen).toEqual([[after, ["table.density", "confirm.typedDelete"]]]);
    await expect(getSettings()).resolves.toEqual(after);
    const reset = await resetSettings(["confirm.typedDelete"]);
    expect(reset.values.confirmTypedDelete).toBe(true);
    expect(reset.modified).toEqual(["table.density"]);
    expect(seen[1]).toEqual([reset, ["confirm.typedDelete"]]);
    stop();
    await resetSettings([]);
    expect(seen).toHaveLength(2);
    await expect(getSettings()).resolves.toEqual(defaultSnapshot());
    await expect(setSettings({})).rejects.toEqual({ kind: "invalid", message: SETTINGS_EMPTY_PATCH });
    expect(fake.calls).toEqual([]);
    expect(fake.listeners).toEqual([]);
  });
});

describe("tauri mode", () => {
  beforeEach(() => {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
  });

  it("sends exactly the frozen arguments, returns payloads and rethrows IpcErrors verbatim", async () => {
    const s = snap({ values: { ...DEFAULT_SETTINGS, workbenchTheme: "k8x-light" }, modified: ["workbench.theme"] });
    fake.reply = { status: "ok", data: s };
    await expect(getSettings()).resolves.toEqual(s);
    await expect(setSettings({ workbenchTheme: "k8x-light" })).resolves.toEqual(s);
    const keys: SettingKey[] = ["workbench.theme"];
    await expect(resetSettings(keys)).resolves.toEqual(s);
    expect(fake.calls).toEqual([
      { cmd: "get", args: [] },
      { cmd: "set", args: [{ workbenchTheme: "k8x-light" }] },
      { cmd: "reset", args: [["workbench.theme"]] },
    ]);
    expect(fake.calls[2].args[0]).not.toBe(keys);
    const err = { kind: "config", path: "C:/x/settings.json", message: "settings are read-only: untrusted" };
    fake.reply = { status: "error", error: err };
    await expect(setSettings({ tableDensity: "compact" })).rejects.toEqual(err);
    await expect(getSettings()).rejects.toEqual(err);
  });

  it("onSettingsChanged forwards valid broadcasts only and unlistens", async () => {
    const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
    const stop = await onSettingsChanged((s, k) => seen.push([s, k]));
    expect(fake.listeners).toHaveLength(1);
    const good = snap({ values: { ...DEFAULT_SETTINGS, confirmTypedDelete: false }, modified: ["confirm.typedDelete"] });
    fake.listeners[0]({ payload: { keys: ["confirm.typedDelete"], snapshot: good } });
    fake.listeners[0]({ payload: { keys: ["x"], snapshot: { values: { workbenchTheme: "evil" } } } });
    fake.listeners[0]({ payload: null });
    fake.listeners[0]({ payload: { keys: ["table.density", "bogus.key"], snapshot: good } });
    expect(seen).toEqual([
      [good, ["confirm.typedDelete"]],
      [good, ["table.density"]],
    ]);
    stop();
    expect(fake.unlistened).toBe(1);
    // Rejected payloads (2 here) trigger a re-fetch instead of a silent drop.
    await vi.waitFor(() => expect(fake.calls).toEqual([{ cmd: "get", args: [] }, { cmd: "get", args: [] }]));
  });

  it("applies a real 4-key config-changed broadcast changing confirmTypedDelete", async () => {
    const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
    await onSettingsChanged((s, k) => seen.push([s, k]));
    const real = snap({
      values: { workbenchTheme: "auto", tableDensity: "compact", confirmTypedDelete: false, windowOnClusterSwitch: "newWindow", workbenchGroupColors: {}, terminalWindowsShell: "powershell", ...PINS, ...INSPECTOR, ...TABLE },
      modified: ["confirm.typedDelete"],
    });
    fake.listeners[0]({ payload: { keys: ["confirm.typedDelete"], snapshot: real } });
    expect(seen).toEqual([[real, ["confirm.typedDelete"]]]);
    expect(fake.calls).toEqual([]);
  });

  it("re-fetches via config_get when a payload is rejected and applies the fetched snapshot", async () => {
    const fresh = snap({ values: { ...DEFAULT_SETTINGS, confirmTypedDelete: false }, modified: ["confirm.typedDelete"] });
    fake.reply = { status: "ok", data: fresh };
    const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
    await onSettingsChanged((s, k) => seen.push([s, k]));
    fake.listeners[0]({
      payload: { keys: ["confirm.typedDelete"], snapshot: { values: { workbenchTheme: "auto" } } },
    });
    await vi.waitFor(() => expect(seen).toEqual([[fresh, ["confirm.typedDelete"]]]));
    expect(fake.calls).toEqual([{ cmd: "get", args: [] }]);
  });

  it("a failed or invalid re-fetch is swallowed (no listener call, no throw)", async () => {
    fake.reply = { status: "error", error: { kind: "invalid", message: "x" } };
    const seen: unknown[] = [];
    await onSettingsChanged((s) => seen.push(s));
    fake.listeners[0]({ payload: { keys: [], snapshot: null } });
    await vi.waitFor(() => expect(fake.calls).toHaveLength(1));
    await Promise.resolve();
    expect(seen).toEqual([]);
  });
});

// ---- CS-26-0 (UI wire tail): workbench.groupColors -------------------------
// openspec/changes/cs-26-kind-colors/design.md R-26-3. Planner-owned.
describe("CS-26 workbench.groupColors", () => {
  const withColors = (workbenchGroupColors: unknown): unknown => ({
    ...defaultSnapshot(),
    values: { ...DEFAULT_SETTINGS, workbenchGroupColors },
  });

  it("isSettingsSnapshot accepts a 5-key snapshot with valid group colours", () => {
    expect(isSettingsSnapshot(withColors({}))).toBe(true);
    expect(isSettingsSnapshot(withColors({ workloads: hex("aabbcc"), custom: hex("010203") }))).toBe(true);
    expect(
      isSettingsSnapshot(
        withColors({
          cluster: hex("000001"),
          workloads: hex("000002"),
          config: hex("000003"),
          network: hex("000004"),
          storage: hex("000005"),
          access: hex("000006"),
          custom: hex("000007"),
        }),
      ),
    ).toBe(true);
    expect(
      isSettingsSnapshot(snap({ modified: ["workbench.groupColors"], warnings: [{ kind: "invalidValue", key: "workbench.groupColors" }] })),
    ).toBe(true);
  });

  it("isSettingsSnapshot rejects bad group colours (never reaches a style property)", () => {
    const bad: unknown[] = [
      withColors(null),
      withColors(hex("000000")),
      withColors([hex("000000")]),
      withColors({ pods: hex("000000") }),
      withColors({ Cluster: hex("000000") }),
      withColors({ __proto__: { cluster: hex("000000") }, network: hex("fff") }),
      withColors({ cluster: hex("fff") }),
      withColors({ cluster: hex("1a2b3c80") }),
      withColors({ cluster: "red" }),
      withColors({ cluster: "var(--color-bg)" }),
      withColors({ cluster: "#1a2b3c;background:url(x)" }),
      withColors({ cluster: " #1a2b3c" }),
      withColors({ cluster: null }),
      withColors({ cluster: 0x1a2b3c }),
      { ...defaultSnapshot(), values: { workbenchTheme: "auto", tableDensity: "compact", confirmTypedDelete: true, windowOnClusterSwitch: "newWindow" } },
    ];
    for (const b of bad) expect(isSettingsSnapshot(b), JSON.stringify(b)).toBe(false);
  });

  it("mock store sets (whole-object replace), reports the key and resets it", async () => {
    const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
    await onSettingsChanged((s, k) => seen.push([s, k]));
    const a = await setSettings({ workbenchGroupColors: { workloads: hex("112233"), access: hex("abcdef") } });
    expect(a.values.workbenchGroupColors).toEqual({ workloads: hex("112233"), access: hex("abcdef") });
    expect(a.modified).toEqual(["workbench.groupColors"]);
    expect(seen[0]?.[1]).toEqual(["workbench.groupColors"]);
    const b = await setSettings({ workbenchGroupColors: { network: hex("445566") } });
    expect(b.values.workbenchGroupColors).toEqual({ network: hex("445566") });
    // A returned snapshot is a copy: mutating it never changes the store or the defaults.
    (b.values.workbenchGroupColors as Record<string, string>).cluster = hex("000000");
    expect((await getSettings()).values.workbenchGroupColors).toEqual({ network: hex("445566") });
    const r = await resetSettings(["workbench.groupColors"]);
    expect(r.values.workbenchGroupColors).toEqual({});
    expect(r.modified).toEqual([]);
    expect(DEFAULT_SETTINGS.workbenchGroupColors).toEqual({});
    expect(fake.calls).toEqual([]);
  });

  it("labels the key for the Settings section", () => {
    expect(SETTING_LABELS["workbench.groupColors"]).toBe("Tab colors");
  });
});

// ---- CS-26-0b (UI wire tail): workbench.{sideBar,panel,auxBar}.pinned -------
// openspec/changes/cs-26-kind-colors/design.md R-26-9. Planner-owned. Written
// with loose casts so it type-checks before `just gen-types` adds the fields.
describe("CS-26b panel pins", () => {
  const withValues = (extra: Record<string, unknown>): Record<string, unknown> => ({
    ...defaultSnapshot(),
    values: { ...DEFAULT_SETTINGS, ...PINS, ...extra },
  });

  it("DEFAULT_SETTINGS and defaultSnapshot carry the three pins as true, deep-copied per call", () => {
    expect(DEFAULT_SETTINGS).toMatchObject(PINS);
    const a = defaultSnapshot();
    expect(a.values).toMatchObject(PINS);
    (a.values as unknown as Record<string, unknown>).workbenchPanelPinned = false;
    expect(defaultSnapshot().values).toMatchObject(PINS);
    expect(Object.keys(DEFAULT_SETTINGS)).toHaveLength(20); // Superseded by CS-34-2 (16) and CS-35 (20)
  });

  it("labels each pin key for the Settings UI", () => {
    for (const key of PIN_KEYS) {
      const label = (SETTING_LABELS as Record<string, string>)[key];
      expect(typeof label, key).toBe("string");
      expect(label.length, key).toBeGreaterThan(0);
    }
  });

  it("isSettingsSnapshot accepts exactly 8 value keys with boolean pins", () => {
    expect(isSettingsSnapshot(withValues({}))).toBe(true);
    for (const key of Object.keys(PINS)) expect(isSettingsSnapshot(withValues({ [key]: false })), key).toBe(true);
    expect(
      isSettingsSnapshot({
        ...withValues({ workbenchSideBarPinned: false }),
        modified: [...PIN_KEYS],
        warnings: [{ kind: "invalidValue", key: "workbench.auxBar.pinned" }],
      }),
    ).toBe(true);
  });

  it("isSettingsSnapshot rejects missing, non-boolean and extra pin values", () => {
    const sevenKeys: Record<string, unknown> = { ...DEFAULT_SETTINGS, ...PINS };
    delete sevenKeys.workbenchSideBarPinned;
    const bad: unknown[] = [
      // the old 5-key shape
      { ...defaultSnapshot(), values: fiveKeyValues() },
      { ...defaultSnapshot(), values: sevenKeys },
      { ...defaultSnapshot(), modified: ["workbench.bogus.pinned"] },
      withValues({ extra: true }),
    ];
    for (const key of Object.keys(PINS)) {
      for (const v of ["true", "false", 0, 1, null, undefined, [], {}]) bad.push(withValues({ [key]: v }));
    }
    for (const b of bad) expect(isSettingsSnapshot(b), JSON.stringify(b)).toBe(false);
  });

  it("mock store sets one pin without touching the others, reports the key and resets it", async () => {
    const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
    await onSettingsChanged((s, k) => seen.push([s, k]));
    const a = await setSettings(asPatch({ workbenchPanelPinned: false }));
    expect(a.values).toMatchObject({ ...PINS, workbenchPanelPinned: false });
    expect(a.modified).toEqual(["workbench.panel.pinned"]);
    expect(seen[0]?.[1]).toEqual(["workbench.panel.pinned"]);
    const b = await setSettings(asPatch({ workbenchAuxBarPinned: false, workbenchSideBarPinned: false }));
    expect(b.values).toMatchObject({ workbenchSideBarPinned: false, workbenchPanelPinned: false, workbenchAuxBarPinned: false });
    expect(b.modified).toEqual(["workbench.sideBar.pinned", "workbench.panel.pinned", "workbench.auxBar.pinned"]);
    // Writing a pin back to true still counts as modified (explicit entry), as in Rust.
    const c = await setSettings(asPatch({ workbenchSideBarPinned: true }));
    expect(c.values).toMatchObject({ workbenchSideBarPinned: true, workbenchPanelPinned: false });
    const r = await resetSettings(asKeys(["workbench.panel.pinned"]));
    expect(r.values).toMatchObject({ workbenchPanelPinned: true, workbenchAuxBarPinned: false });
    expect(r.modified).not.toContain("workbench.panel.pinned");
    const all = await resetSettings([]);
    expect(all.values).toMatchObject(PINS);
    expect(all.modified).toEqual([]);
    expect(fake.calls).toEqual([]);
  });

  it("mock store rejects non-boolean pin patches", async () => {
    for (const v of ["false", 0, null, []]) {
      await expect(setSettings(asPatch({ workbenchPanelPinned: v })), String(v)).rejects.toBeDefined();
    }
    await expect(getSettings().then((s) => s.values)).resolves.toMatchObject(PINS);
  });

  describe("tauri mode", () => {
    beforeEach(() => {
      (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    });
    afterEach(() => {
      delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    });

    it("forwards an 8-key config-changed broadcast and refetches on the stale 5-key shape", async () => {
      const fresh = withValues({ workbenchAuxBarPinned: false }) as SettingsSnapshot;
      fake.reply = { status: "ok", data: fresh };
      const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
      await onSettingsChanged((s, k) => seen.push([s, k]));
      const eight = { ...fresh, modified: ["workbench.auxBar.pinned"] };
      fake.listeners[0]({ payload: { keys: ["workbench.auxBar.pinned"], snapshot: eight } });
      expect(seen).toEqual([[eight, ["workbench.auxBar.pinned"]]]);
      expect(fake.calls).toEqual([]);
      // A stale/forged 5-key snapshot is rejected and replaced by a fetch.
      fake.listeners[0]({ payload: { keys: ["workbench.panel.pinned"], snapshot: { ...defaultSnapshot(), values: fiveKeyValues() } } });
      await vi.waitFor(() => expect(fake.calls).toEqual([{ cmd: "get", args: [] }]));
      await vi.waitFor(() => expect(seen).toHaveLength(2));
    });

    it("a pin key in a broadcast is accepted, an unknown pin-like key is dropped", async () => {
      const seen: Array<[SettingsSnapshot, SettingKey[]]> = [];
      await onSettingsChanged((s, k) => seen.push([s, k]));
      const good = withValues({}) as SettingsSnapshot;
      fake.listeners[0]({ payload: { keys: ["workbench.sideBar.pinned", "workbench.sidebar.pinned"], snapshot: good } });
      expect(seen).toEqual([[good, ["workbench.sideBar.pinned"]]]);
    });
  });
});

// CS-34-2: the seven inspector.* keys — UI mirror of the Rust deserializers.
describe("CS-34-2 inspector settings", () => {
  const withInspector = (extra: Record<string, unknown>): unknown => ({ ...defaultSnapshot(), values: { ...DEFAULT_SETTINGS, ...extra } });

  it("isSettingsSnapshot accepts valid inspector values and rejects bad or missing ones", () => {
    expect(isSettingsSnapshot(withInspector({ inspectorPodLayout: "tabs", inspectorWidth: 320 }))).toBe(true);
    expect(isSettingsSnapshot(withInspector({ inspectorWidth: 640 }))).toBe(true);
    const bad: Array<Record<string, unknown>> = [
      { inspectorPodLayout: "grid" },
      { inspectorPodLayout: null },
      { inspectorWidth: 319 },
      { inspectorWidth: 641 },
      { inspectorWidth: 400.5 },
      { inspectorWidth: "400" },
      ...Object.keys(INSPECTOR)
        .filter((k) => typeof (INSPECTOR as Record<string, unknown>)[k] === "boolean")
        .map((k) => ({ [k]: "true" })),
    ];
    for (const b of bad) expect(isSettingsSnapshot(withInspector(b)), JSON.stringify(b)).toBe(false);
    const missing: Record<string, unknown> = { ...DEFAULT_SETTINGS };
    delete missing.inspectorWidth;
    expect(isSettingsSnapshot({ ...defaultSnapshot(), values: missing })).toBe(false);
  });

  it("mock store sets, reports and resets inspector keys", async () => {
    const a = await setSettings(asPatch({ inspectorPodLayout: "tabs", inspectorWidth: 512, inspectorPodRawJson: true }));
    expect(a.values).toMatchObject({ inspectorPodLayout: "tabs", inspectorWidth: 512, inspectorPodRawJson: true });
    expect(a.modified).toEqual(["inspector.podLayout", "inspector.width", "inspector.podRawJson"]);
    const r = await resetSettings(asKeys(["inspector.width"]));
    expect(r.values).toMatchObject({ inspectorPodLayout: "tabs", inspectorWidth: 400 });
    expect(r.modified).toEqual(["inspector.podLayout", "inspector.podRawJson"]);
    const all = await resetSettings([]);
    expect(all.values).toMatchObject(INSPECTOR);
  });

  it("mock store rejects bad inspector patches and writes nothing", async () => {
    const bad: Array<Record<string, unknown>> = [
      { workbenchTheme: "k8x-light", inspectorWidth: 900 },
      { inspectorWidth: 319.5 },
      { inspectorPodLayout: "grid" },
      { inspectorSectionShortcuts: "false" },
    ];
    for (const p of bad) await expect(setSettings(asPatch(p)), JSON.stringify(p)).rejects.toMatchObject({ kind: "invalid" });
    await expect(setSettings(asPatch({ inspectorWidth: 900 }))).rejects.toMatchObject({
      message: "inspectorWidth must be an integer from 320 to 640",
    });
    const s = await getSettings();
    expect(s.values).toMatchObject({ ...INSPECTOR, workbenchTheme: "auto" });
    expect(s.modified).toEqual([]);
  });
});
