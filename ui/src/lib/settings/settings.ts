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
import { commands, events } from "../bindings";
import { NAV_GROUP_IDS } from "../nav/tree";
import { isGroupColors, isHexColor } from "../theme/groupColors";
import type {
  InspectorPodLayout,
  WindowsShell,
  ClusterSwitchPolicy,
  ConfigChanged,
  Density,
  IpcError,
  GroupColors_Serialize,
  SettingKey,
  Settings_Serialize,
  SettingsPatch_Deserialize,
  SettingsSnapshot_Serialize,
  SettingsWarning,
  ThemePreference,
} from "../bindings";

/** CS-26: `config_get`/`config_set`/`config_reset` return the Serialize form
 *  (absent groups omitted, never `null`); the aliases keep one UI-wide name. */
export type Settings = Settings_Serialize;
export type SettingsSnapshot = SettingsSnapshot_Serialize;
/** `workbench.groupColors` value: group id -> `#rrggbb` (absent = theme default). */
export type GroupColors = GroupColors_Serialize;
export type { SettingKey, SettingsWarning };
/** What `config_set` accepts (bindings `SettingsPatch_Deserialize`). */
export type SettingsPatch = SettingsPatch_Deserialize;
export type ThemeSetting = ThemePreference;
export type DensitySetting = Density;

/** Canonical order (UI rows, `modified`, reset-all). */
export const SETTING_KEYS: readonly SettingKey[] = [
  "workbench.theme",
  "table.density",
  "confirm.typedDelete",
  "window.onClusterSwitch",
  "workbench.groupColors",
  "workbench.sideBar.pinned",
  "workbench.panel.pinned",
  "workbench.auxBar.pinned",
  "terminal.windowsShell",
  "inspector.podLayout",
  "inspector.rememberCollapsed",
  "inspector.width",
  "inspector.serviceEndpoints",
  "inspector.sectionShortcuts",
  "inspector.podRawJson",
  "inspector.keepDeletedSnapshot",
  "table.sortCycle",
  "table.confirmTypeThreshold",
  "table.hiddenRowsOnFilter",
  "table.rowMenuHover",
];

/** `table.confirmTypeThreshold` bounds (CS-35; same as Rust `TABLE_CONFIRM_TYPE_THRESHOLD_*`). */
export const TABLE_CONFIRM_TYPE_THRESHOLD_MIN = 5;
export const TABLE_CONFIRM_TYPE_THRESHOLD_MAX = 50;
export const TABLE_CONFIRM_TYPE_THRESHOLD_DEFAULT = 10;

/** `true` iff `value` is a valid `table.confirmTypeThreshold` (integer 0 or 5..=50). */
export function isConfirmTypeThreshold(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    (value === 0 || (value >= TABLE_CONFIRM_TYPE_THRESHOLD_MIN && value <= TABLE_CONFIRM_TYPE_THRESHOLD_MAX))
  );
}

/** Allowed values of the CS-35 enum keys (mirror of the Rust enums). */
const TABLE_ENUM_VALUES = {
  tableSortCycle: ["threeState", "twoState"],
  tableHiddenRowsOnFilter: ["unselect", "keep"],
  tableRowMenuHover: ["hover", "always"],
} as const;
const TABLE_ENUM_FIELDS = ["tableSortCycle", "tableHiddenRowsOnFilter", "tableRowMenuHover"] as const;

/** `inspector.width` bounds (CS-34; same as Rust `INSPECTOR_WIDTH_*`). */
export const INSPECTOR_WIDTH_MIN = 320;
export const INSPECTOR_WIDTH_MAX = 640;
export const INSPECTOR_WIDTH_DEFAULT = 400;

/** Allowed `inspectorPodLayout` values (CS-34); the Record forces exhaustiveness vs bindings. */
const INSPECTOR_POD_LAYOUT_SET: Readonly<Record<InspectorPodLayout, true>> = { sections: true, tabs: true };
export const INSPECTOR_POD_LAYOUT_VALUES = Object.keys(INSPECTOR_POD_LAYOUT_SET) as readonly InspectorPodLayout[];

/** `true` iff `value` is a valid `inspector.width` (integer 320..=640). */
export function isInspectorWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= INSPECTOR_WIDTH_MIN &&
    value <= INSPECTOR_WIDTH_MAX
  );
}

/** Allowed `terminalWindowsShell` values (CS-H10); the Record forces exhaustiveness vs bindings. */
const WINDOWS_SHELL_SET: Readonly<Record<WindowsShell, true>> = { powershell: true, cmd: true, gitBash: true };
export const WINDOWS_SHELL_VALUES = Object.keys(WINDOWS_SHELL_SET) as readonly WindowsShell[];
export const WINDOWS_SHELL_LABELS: Readonly<Record<WindowsShell, string>> = {
  powershell: "PowerShell",
  cmd: "Command Prompt (cmd)",
  gitBash: "Git Bash",
};

/** Allowed `windowOnClusterSwitch` values; the Record forces exhaustiveness vs bindings. */
const CLUSTER_SWITCH_SET: Readonly<Record<ClusterSwitchPolicy, true>> = { newWindow: true, keepTabs: true };
export const CLUSTER_SWITCH_VALUES = Object.keys(CLUSTER_SWITCH_SET) as readonly ClusterSwitchPolicy[];
/** Option labels (Opus ruling Q1). */
export const CLUSTER_SWITCH_LABELS: Readonly<Record<ClusterSwitchPolicy, string>> = {
  newWindow: "Open in a new window",
  keepTabs: "Switch this window, keep tabs",
};

/** Same defaults as Rust `Settings::default()` (DECISIONS #40: typed delete ON). */
export const DEFAULT_SETTINGS: Readonly<Settings> = {
  workbenchTheme: "auto",
  tableDensity: "compact",
  confirmTypedDelete: true,
  windowOnClusterSwitch: "newWindow",
  workbenchGroupColors: {},
  workbenchSideBarPinned: true,
  workbenchPanelPinned: true,
  workbenchAuxBarPinned: true,
  terminalWindowsShell: "powershell",
  inspectorPodLayout: "sections",
  inspectorRememberCollapsed: true,
  inspectorWidth: INSPECTOR_WIDTH_DEFAULT,
  inspectorServiceEndpoints: true,
  inspectorSectionShortcuts: false,
  inspectorPodRawJson: false,
  inspectorKeepDeletedSnapshot: true,
  tableSortCycle: "threeState",
  tableConfirmTypeThreshold: TABLE_CONFIRM_TYPE_THRESHOLD_DEFAULT,
  tableHiddenRowsOnFilter: "unselect",
  tableRowMenuHover: "hover",
};

/** Row labels (also the controls' accessible names). */
export const SETTING_LABELS: Readonly<Record<SettingKey, string>> = {
  "workbench.theme": "Theme",
  "table.density": "Table density",
  "confirm.typedDelete": 'Require typing "delete" to confirm deletes',
  "window.onClusterSwitch": "On cluster switch",
  "workbench.groupColors": "Tab colors",
  "workbench.sideBar.pinned": "Pin primary side bar",
  "workbench.panel.pinned": "Pin panel",
  "workbench.auxBar.pinned": "Pin secondary side bar",
  "terminal.windowsShell": "Terminal shell",
  "inspector.podLayout": "Pod inspector layout",
  "inspector.rememberCollapsed": "Remember collapsed sections",
  "inspector.width": "Inspector width",
  "inspector.serviceEndpoints": "Show Service endpoints",
  "inspector.sectionShortcuts": "Section shortcuts (Alt+1..9)",
  "inspector.podRawJson": "Show Raw JSON for pods",
  "inspector.keepDeletedSnapshot": "Keep snapshot of deleted objects",
  "table.sortCycle": "Column sort cycle",
  "table.confirmTypeThreshold": "Type count to confirm bulk delete above",
  "table.hiddenRowsOnFilter": "Selected rows hidden by a filter",
  "table.rowMenuHover": "Row action menu",
};

export const SETTINGS_EMPTY_PATCH = "settings patch is empty — set at least one key";

/** A fresh defaults snapshot (writable, nothing modified, no warnings). */
export function defaultSnapshot(): SettingsSnapshot {
  return {
    values: { ...DEFAULT_SETTINGS, workbenchGroupColors: { ...DEFAULT_SETTINGS.workbenchGroupColors } },
    modified: [],
    warnings: [],
    writable: true,
  };
}

/** One warning of the closed wire set (design §3.1). */
function isSettingsWarning(value: unknown): value is SettingsWarning {
  if (typeof value !== "object" || value === null) return false;
  const w = value as Record<string, unknown>;
  switch (w.kind) {
    case "unknownKey":
      return typeof w.key === "string";
    case "invalidValue":
      return typeof w.key === "string" && (SETTING_KEYS as readonly string[]).includes(w.key);
    case "newerVersion":
      return typeof w.found === "number";
    case "invalidVersion":
    case "corrupt":
    case "tooLarge":
    case "untrusted":
    case "noDirectory":
      return true;
    default:
      return false;
  }
}

/** Structural guard for an untrusted payload (event, mock store). */
export function isSettingsSnapshot(value: unknown): value is SettingsSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  const values = s.values;
  if (typeof values !== "object" || values === null) return false;
  const v = values as Record<string, unknown>;
  // Closed value set — exactly the 20 known keys, typed (design D2; CS-H10; CS-34; CS-35).
  if (Object.keys(v).length !== 20) return false;
  if (typeof v.inspectorPodLayout !== "string" || !(INSPECTOR_POD_LAYOUT_VALUES as readonly string[]).includes(v.inspectorPodLayout)) {
    return false;
  }
  if (!isInspectorWidth(v.inspectorWidth)) return false;
  if (!INSPECTOR_BOOL_FIELDS.every((f) => typeof v[f] === "boolean")) return false;
  for (const f of TABLE_ENUM_FIELDS) {
    if (!(TABLE_ENUM_VALUES[f] as readonly unknown[]).includes(v[f])) return false;
  }
  if (!isConfirmTypeThreshold(v.tableConfirmTypeThreshold)) return false;
  if (typeof v.terminalWindowsShell !== "string" || !(WINDOWS_SHELL_VALUES as readonly string[]).includes(v.terminalWindowsShell)) {
    return false;
  }
  if (v.workbenchTheme !== "auto" && v.workbenchTheme !== "k8x-dark" && v.workbenchTheme !== "k8x-light") return false;
  if (v.tableDensity !== "compact" && v.tableDensity !== "comfortable") return false;
  if (typeof v.confirmTypedDelete !== "boolean") return false;
  if (typeof v.windowOnClusterSwitch !== "string" || !(CLUSTER_SWITCH_VALUES as readonly string[]).includes(v.windowOnClusterSwitch)) {
    return false;
  }
  // CS-26: only validated `#rrggbb` values under the 7 group ids (R-26-3).
  if (!isGroupColors(v.workbenchGroupColors)) return false;
  // CS-26 R-26-9: the panel pins are strict booleans.
  if (!PIN_FIELDS.every((f) => typeof v[f] === "boolean")) return false;
  if (!Array.isArray(s.modified) || !s.modified.every((k) => (SETTING_KEYS as readonly string[]).includes(k))) {
    return false;
  }
  if (!Array.isArray(s.warnings) || !s.warnings.every(isSettingsWarning)) return false;
  if (typeof s.writable !== "boolean") return false;
  return true;
}

/** Snapshot value field of each panel pin (CS-26 R-26-9). */
const PIN_FIELDS = ["workbenchSideBarPinned", "workbenchPanelPinned", "workbenchAuxBarPinned"] as const;

/** Snapshot value field of each CS-34 boolean `inspector.*` key. */
const INSPECTOR_BOOL_FIELDS = [
  "inspectorRememberCollapsed",
  "inspectorServiceEndpoints",
  "inspectorSectionShortcuts",
  "inspectorPodRawJson",
  "inspectorKeepDeletedSnapshot",
] as const;

/** `true` iff the patch turns typed delete confirmation OFF (needs a UI confirm). */
export function weakensSafety(patch: SettingsPatch): boolean {
  return patch.confirmTypedDelete === false;
}

/** Plain-text line for one warning (design §4.1 table). */
export function warningText(warning: SettingsWarning): string {
  switch (warning.kind) {
    case "unknownKey":
      return `Unknown setting "${warning.key}" ignored`;
    case "invalidValue":
      return `Invalid value for ${warning.key} — default used`;
    case "invalidVersion":
      return "settingsVersion is not a positive integer — treated as 1";
    case "corrupt":
      return "settings.json is not valid JSONC — defaults in use; the next change backs it up to settings.json.bak";
    case "tooLarge":
      return "settings.json is larger than 256 KiB — defaults in use; the next change backs it up to settings.json.bak";
    case "newerVersion":
      return `settings.json was written by a newer k8x (version ${warning.found}) — settings are read-only`;
    case "untrusted":
      return "settings.json is a link or writable by other users — ignored, defaults in use; settings are read-only";
    case "noDirectory":
      return "No per-user settings folder — defaults in use; changes are not saved";
  }
}

/** Keys a patch touches, canonical order (`null`/absent = untouched). */
function patchKeys(patch: SettingsPatch): SettingKey[] {
  const keys: SettingKey[] = [];
  if (patch.workbenchTheme != null) keys.push("workbench.theme");
  if (patch.tableDensity != null) keys.push("table.density");
  if (patch.confirmTypedDelete != null) keys.push("confirm.typedDelete");
  if (patch.windowOnClusterSwitch != null) keys.push("window.onClusterSwitch");
  if (patch.workbenchGroupColors != null) keys.push("workbench.groupColors");
  if (patch.workbenchSideBarPinned != null) keys.push("workbench.sideBar.pinned");
  if (patch.workbenchPanelPinned != null) keys.push("workbench.panel.pinned");
  if (patch.workbenchAuxBarPinned != null) keys.push("workbench.auxBar.pinned");
  if (patch.terminalWindowsShell != null) keys.push("terminal.windowsShell");
  if (patch.inspectorPodLayout != null) keys.push("inspector.podLayout");
  if (patch.inspectorRememberCollapsed != null) keys.push("inspector.rememberCollapsed");
  if (patch.inspectorWidth != null) keys.push("inspector.width");
  if (patch.inspectorServiceEndpoints != null) keys.push("inspector.serviceEndpoints");
  if (patch.inspectorSectionShortcuts != null) keys.push("inspector.sectionShortcuts");
  if (patch.inspectorPodRawJson != null) keys.push("inspector.podRawJson");
  if (patch.inspectorKeepDeletedSnapshot != null) keys.push("inspector.keepDeletedSnapshot");
  if (patch.tableSortCycle != null) keys.push("table.sortCycle");
  if (patch.tableConfirmTypeThreshold != null) keys.push("table.confirmTypeThreshold");
  if (patch.tableHiddenRowsOnFilter != null) keys.push("table.hiddenRowsOnFilter");
  if (patch.tableRowMenuHover != null) keys.push("table.rowMenuHover");
  return keys;
}

// ---- mock-mode store (tests / browser dev) --------------------------------
// Module state; `resetMockSettings()` (test-setup afterEach) restores it.
let mockSnapshot: SettingsSnapshot = defaultSnapshot();
const mockModified = new Set<SettingKey>();
const mockListeners = new Set<(snapshot: SettingsSnapshot, keys: SettingKey[]) => void>();

function cloneSnapshot(s: SettingsSnapshot): SettingsSnapshot {
  return {
    values: { ...s.values, workbenchGroupColors: { ...s.values.workbenchGroupColors } },
    modified: [...s.modified],
    warnings: [...s.warnings],
    writable: s.writable,
  };
}

/** Mock `config_set` of `workbench.groupColors`: a FRESH object (whole
 *  replace, as Rust), `null` entries dropped, values lowercased; an unknown
 *  id or a non-`#rrggbb` value rejects like the Rust deserializer. */
function mockGroupColors(patch: NonNullable<SettingsPatch["workbenchGroupColors"]>): GroupColors {
  const entries = Object.entries(patch).filter(([, value]) => value != null);
  const candidate = Object.fromEntries(entries) as Record<string, unknown>;
  if (!isGroupColors(candidate)) {
    throw { kind: "invalid", message: "workbenchGroupColors: keys must be sidebar group ids, values #rrggbb" } satisfies IpcError;
  }
  const out: Record<string, string> = {};
  for (const id of NAV_GROUP_IDS) {
    const value = candidate[id];
    if (isHexColor(value)) out[id] = value.toLowerCase();
  }
  return out as GroupColors;
}

function notifyMock(keys: SettingKey[]): void {
  const snapshot = cloneSnapshot(mockSnapshot);
  for (const listener of [...mockListeners]) listener(snapshot, [...keys]);
}

/** Unwrap the tauri-specta `typedError` result; rethrow `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

export async function getSettings(): Promise<SettingsSnapshot> {
  if (isMockMode()) return cloneSnapshot(mockSnapshot);
  return unwrap(commands.configGet());
}

export async function setSettings(patch: SettingsPatch): Promise<SettingsSnapshot> {
  if (isMockMode()) {
    const keys = patchKeys(patch);
    if (keys.length === 0) throw { kind: "invalid", message: SETTINGS_EMPTY_PATCH } satisfies IpcError;
    // Validate before any write so a rejected patch changes nothing.
    const groupColors = patch.workbenchGroupColors != null ? mockGroupColors(patch.workbenchGroupColors) : null;
    // Pins: a JSON boolean only, as the Rust deserializer (static error text).
    for (const f of PIN_FIELDS) {
      const pin: unknown = patch[f];
      if (pin != null && typeof pin !== "boolean") {
        throw { kind: "invalid", message: "pinned settings must be true or false" } satisfies IpcError;
      }
    }
    // CS-34: validate every inspector.* value before writing anything (Rust rejects the whole patch).
    const layout: unknown = patch.inspectorPodLayout;
    if (layout != null && !(INSPECTOR_POD_LAYOUT_VALUES as readonly unknown[]).includes(layout)) {
      throw { kind: "invalid", message: "inspectorPodLayout must be sections or tabs" } satisfies IpcError;
    }
    if (patch.inspectorWidth != null && !isInspectorWidth(patch.inspectorWidth)) {
      throw { kind: "invalid", message: "inspectorWidth must be an integer from 320 to 640" } satisfies IpcError;
    }
    for (const f of INSPECTOR_BOOL_FIELDS) {
      const flag: unknown = patch[f];
      if (flag != null && typeof flag !== "boolean") {
        throw { kind: "invalid", message: "pinned settings must be true or false" } satisfies IpcError;
      }
    }
    // CS-35: validate every table.* value before writing anything (Rust rejects the whole patch).
    for (const f of TABLE_ENUM_FIELDS) {
      const value: unknown = patch[f];
      if (value != null && !(TABLE_ENUM_VALUES[f] as readonly unknown[]).includes(value)) {
        throw { kind: "invalid", message: "invalid table setting value" } satisfies IpcError;
      }
    }
    if (patch.tableConfirmTypeThreshold != null && !isConfirmTypeThreshold(patch.tableConfirmTypeThreshold)) {
      throw {
        kind: "invalid",
        message: "tableConfirmTypeThreshold must be 0 or an integer from 5 to 50",
      } satisfies IpcError;
    }
    if (patch.workbenchTheme != null) mockSnapshot.values.workbenchTheme = patch.workbenchTheme;
    if (patch.tableDensity != null) mockSnapshot.values.tableDensity = patch.tableDensity;
    if (patch.confirmTypedDelete != null) mockSnapshot.values.confirmTypedDelete = patch.confirmTypedDelete;
    if (patch.windowOnClusterSwitch != null) mockSnapshot.values.windowOnClusterSwitch = patch.windowOnClusterSwitch;
    if (groupColors !== null) mockSnapshot.values.workbenchGroupColors = groupColors;
    if (patch.terminalWindowsShell != null) mockSnapshot.values.terminalWindowsShell = patch.terminalWindowsShell;
    if (patch.inspectorPodLayout != null) mockSnapshot.values.inspectorPodLayout = patch.inspectorPodLayout;
    if (patch.inspectorWidth != null) mockSnapshot.values.inspectorWidth = patch.inspectorWidth;
    for (const f of INSPECTOR_BOOL_FIELDS) {
      const flag = patch[f];
      if (flag != null) mockSnapshot.values[f] = flag;
    }
    if (patch.tableSortCycle != null) mockSnapshot.values.tableSortCycle = patch.tableSortCycle;
    if (patch.tableConfirmTypeThreshold != null) {
      mockSnapshot.values.tableConfirmTypeThreshold = patch.tableConfirmTypeThreshold;
    }
    if (patch.tableHiddenRowsOnFilter != null) mockSnapshot.values.tableHiddenRowsOnFilter = patch.tableHiddenRowsOnFilter;
    if (patch.tableRowMenuHover != null) mockSnapshot.values.tableRowMenuHover = patch.tableRowMenuHover;
    for (const f of PIN_FIELDS) {
      const pin = patch[f];
      if (pin != null) mockSnapshot.values[f] = pin;
    }
    for (const key of keys) mockModified.add(key);
    mockSnapshot.modified = SETTING_KEYS.filter((k) => mockModified.has(k));
    notifyMock(keys);
    return cloneSnapshot(mockSnapshot);
  }
  return unwrap(commands.configSet(patch));
}

export async function resetSettings(keys: readonly SettingKey[]): Promise<SettingsSnapshot> {
  if (isMockMode()) {
    // Same normalization as Rust `normalize_reset_keys`: empty = all keys,
    // deduped, canonical order.
    const normalized =
      keys.length === 0 ? [...SETTING_KEYS] : SETTING_KEYS.filter((k) => keys.includes(k));
    for (const key of normalized) {
      mockModified.delete(key);
      if (key === "workbench.theme") mockSnapshot.values.workbenchTheme = DEFAULT_SETTINGS.workbenchTheme;
      if (key === "table.density") mockSnapshot.values.tableDensity = DEFAULT_SETTINGS.tableDensity;
      if (key === "confirm.typedDelete") mockSnapshot.values.confirmTypedDelete = DEFAULT_SETTINGS.confirmTypedDelete;
      if (key === "window.onClusterSwitch") {
        mockSnapshot.values.windowOnClusterSwitch = DEFAULT_SETTINGS.windowOnClusterSwitch;
      }
      if (key === "workbench.groupColors") mockSnapshot.values.workbenchGroupColors = {};
      if (key === "workbench.sideBar.pinned") mockSnapshot.values.workbenchSideBarPinned = true;
      if (key === "workbench.panel.pinned") mockSnapshot.values.workbenchPanelPinned = true;
      if (key === "workbench.auxBar.pinned") mockSnapshot.values.workbenchAuxBarPinned = true;
      if (key === "terminal.windowsShell") mockSnapshot.values.terminalWindowsShell = DEFAULT_SETTINGS.terminalWindowsShell;
      if (key === "inspector.podLayout") mockSnapshot.values.inspectorPodLayout = DEFAULT_SETTINGS.inspectorPodLayout;
      if (key === "inspector.width") mockSnapshot.values.inspectorWidth = DEFAULT_SETTINGS.inspectorWidth;
      if (key === "inspector.rememberCollapsed") {
        mockSnapshot.values.inspectorRememberCollapsed = DEFAULT_SETTINGS.inspectorRememberCollapsed;
      }
      if (key === "inspector.serviceEndpoints") {
        mockSnapshot.values.inspectorServiceEndpoints = DEFAULT_SETTINGS.inspectorServiceEndpoints;
      }
      if (key === "inspector.sectionShortcuts") {
        mockSnapshot.values.inspectorSectionShortcuts = DEFAULT_SETTINGS.inspectorSectionShortcuts;
      }
      if (key === "inspector.podRawJson") mockSnapshot.values.inspectorPodRawJson = DEFAULT_SETTINGS.inspectorPodRawJson;
      if (key === "inspector.keepDeletedSnapshot") {
        mockSnapshot.values.inspectorKeepDeletedSnapshot = DEFAULT_SETTINGS.inspectorKeepDeletedSnapshot;
      }
      if (key === "table.sortCycle") mockSnapshot.values.tableSortCycle = DEFAULT_SETTINGS.tableSortCycle;
      if (key === "table.confirmTypeThreshold") {
        mockSnapshot.values.tableConfirmTypeThreshold = DEFAULT_SETTINGS.tableConfirmTypeThreshold;
      }
      if (key === "table.hiddenRowsOnFilter") {
        mockSnapshot.values.tableHiddenRowsOnFilter = DEFAULT_SETTINGS.tableHiddenRowsOnFilter;
      }
      if (key === "table.rowMenuHover") mockSnapshot.values.tableRowMenuHover = DEFAULT_SETTINGS.tableRowMenuHover;
    }
    mockSnapshot.modified = SETTING_KEYS.filter((k) => mockModified.has(k));
    notifyMock(normalized);
    return cloneSnapshot(mockSnapshot);
  }
  return unwrap(commands.configReset([...keys]));
}

export async function onSettingsChanged(
  listener: (snapshot: SettingsSnapshot, keys: SettingKey[]) => void,
): Promise<() => void> {
  if (isMockMode()) {
    mockListeners.add(listener);
    return () => {
      mockListeners.delete(listener);
    };
  }
  // The broadcast payload is untrusted: only a full valid snapshot passes,
  // and only known keys are forwarded (design-review R4).
  // A rejected payload is never dropped silently: re-read the store via
  // `config_get` (the source of truth) and apply that instead.
  const refetch = (keys: SettingKey[]): void => {
    getSettings().then(
      (fresh) => {
        if (isSettingsSnapshot(fresh)) listener(fresh, keys);
      },
      () => undefined,
    );
  };
  return events.configChanged.listen((event) => {
    const payload: unknown = event.payload;
    const changed = (typeof payload === "object" && payload !== null ? payload : {}) as Partial<ConfigChanged>;
    const keys = Array.isArray(changed.keys)
      ? changed.keys.filter((k): k is SettingKey => (SETTING_KEYS as readonly string[]).includes(k))
      : [];
    if (!isSettingsSnapshot(changed.snapshot) || !Array.isArray(changed.keys)) {
      refetch(keys);
      return;
    }
    listener(changed.snapshot, keys);
  });
}

/** Test helper (mock mode): restore defaults and drop every listener. */
export function resetMockSettings(): void {
  mockSnapshot = defaultSnapshot();
  mockModified.clear();
  mockListeners.clear();
}
