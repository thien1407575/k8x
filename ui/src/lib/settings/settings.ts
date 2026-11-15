/**
 * Settings IPC adapter + pure helpers (CS-07-2, Zone C). The only module
 * that calls `config_get` / `config_set` / `config_reset` or listens to the
 * `config-changed` broadcast. Frozen contract:
 * openspec/changes/cs-07-settings/design.md §4.1 (pinned by
 * `settings.test.ts`).
 *
 * Rules (implementer):
 *   - Tauri mode: `getSettings` → `commands.configGet()`, `setSettings` →
 *     `commands.configSet(patch)` with the patch object AS GIVEN,
 *     `resetSettings` → `commands.configReset([...keys])`; typed `IpcError`s
 *     are rethrown verbatim (as `api.ts` `unwrap`);
 *   - `onSettingsChanged` listens to `events.configChanged` (every window)
 *     and calls back ONLY for payloads passing `isSettingsSnapshot` (keys
 *     filtered to `SETTING_KEYS`); returns the unlisten function;
 *   - `isMockMode()` ⇒ no IPC, no event listener: an in-memory snapshot
 *     (starts at `defaultSnapshot()`), `setSettings`/`resetSettings` update it
 *     (an empty patch rejects with `{ kind: "invalid", message:
 *     SETTINGS_EMPTY_PATCH }`) and then call every registered listener with
 *     `(snapshot, keys)`; `resetMockSettings()` restores defaults and drops
 *     listeners (tests);
 *   - every text helper returns plain text (rendered as text nodes only).
 *   - nothing here logs.
 */
import { isMockMode } from "../api";
import type {
  Density,
  IpcError,
  SettingKey,
  Settings,
  SettingsPatch_Deserialize,
  SettingsSnapshot,
  SettingsWarning,
  ThemePreference,
} from "../bindings";

export type { SettingKey, Settings, SettingsSnapshot, SettingsWarning };
/** What `config_set` accepts (bindings `SettingsPatch_Deserialize`). */
export type SettingsPatch = SettingsPatch_Deserialize;
export type ThemeSetting = ThemePreference;
export type DensitySetting = Density;

/** Canonical order (UI rows, `modified`, reset-all). */
export const SETTING_KEYS: readonly SettingKey[] = ["workbench.theme", "table.density", "confirm.typedDelete"];

/** Same defaults as Rust `Settings::default()` (DECISIONS #40: typed delete ON). */
export const DEFAULT_SETTINGS: Readonly<Settings> = {
  workbenchTheme: "auto",
  tableDensity: "compact",
  confirmTypedDelete: true,
};

/** Row labels (also the controls' accessible names). */
export const SETTING_LABELS: Readonly<Record<SettingKey, string>> = {
  "workbench.theme": "Theme",
  "table.density": "Table density",
  "confirm.typedDelete": 'Require typing "delete" to confirm deletes',
};

export const SETTINGS_EMPTY_PATCH = "settings patch is empty — set at least one key";

/** A fresh defaults snapshot (writable, nothing modified, no warnings). */
export function defaultSnapshot(): SettingsSnapshot {
  return { values: { ...DEFAULT_SETTINGS }, modified: [], warnings: [], writable: true };
}

/** Structural guard for an untrusted payload (event, mock store). */
export function isSettingsSnapshot(value: unknown): value is SettingsSnapshot {
  void value;
  return false;
}

/** `true` iff the patch turns typed delete confirmation OFF (needs a UI confirm). */
export function weakensSafety(patch: SettingsPatch): boolean {
  void patch;
  return false;
}

/** Plain-text line for one warning (design §4.1 table). */
export function warningText(warning: SettingsWarning): string {
  void warning;
  return "";
}

export async function getSettings(): Promise<SettingsSnapshot> {
  void isMockMode;
  throw { kind: "invalid", message: "not implemented (CS-07-2 stub)" } satisfies IpcError;
}

export async function setSettings(patch: SettingsPatch): Promise<SettingsSnapshot> {
  void patch;
  throw { kind: "invalid", message: "not implemented (CS-07-2 stub)" } satisfies IpcError;
}

export async function resetSettings(keys: readonly SettingKey[]): Promise<SettingsSnapshot> {
  void keys;
  throw { kind: "invalid", message: "not implemented (CS-07-2 stub)" } satisfies IpcError;
}

export async function onSettingsChanged(
  listener: (snapshot: SettingsSnapshot, keys: SettingKey[]) => void,
): Promise<() => void> {
  void listener;
  return () => {};
}

/** Test helper (mock mode): restore defaults and drop every listener. */
export function resetMockSettings(): void {}
