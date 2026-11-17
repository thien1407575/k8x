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
    });
    expect([...SETTING_KEYS]).toEqual([
      "workbench.theme",
      "table.density",
      "confirm.typedDelete",
      "window.onClusterSwitch",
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
    expect(after.values).toEqual({ workbenchTheme: "auto", tableDensity: "comfortable", confirmTypedDelete: false, windowOnClusterSwitch: "newWindow" });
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
      values: { workbenchTheme: "auto", tableDensity: "compact", confirmTypedDelete: false, windowOnClusterSwitch: "newWindow" },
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
