/**
 * Settings panel (CS-07-2, Zone C) — modal overlay, works with or without a
 * connected cluster. Frozen contract: openspec/changes/cs-07-settings/
 * design.md §4.2 (pinned by `SettingsPanel.test.tsx`); look per approved
 * `ui-ux.md`.
 *
 * Rules (implementer):
 *   - pure view: no IPC, no storage — the App owns load/save/broadcast;
 *   - `role="dialog"`, `aria-modal="true"`, `aria-label="Settings"`,
 *     `data-testid="settings-panel"`; Escape or the "Close settings" button
 *     ⇒ `onClose()`;
 *   - one row per `SETTING_KEYS` entry, control accessible name =
 *     `SETTING_LABELS[key]`: Theme `<select>` (auto / k8x-dark / k8x-light),
 *     Table density `<select>` (compact / comfortable), typed delete
 *     checkbox + the static hint `FORCE_DELETE_HINT`;
 *   - a change calls `onChange` with a ONE-key patch;
 *   - turning typed delete OFF first shows `settings-weaken-confirm`
 *     ("Turn off" / "Keep on"); `onChange({ confirmTypedDelete: false })`
 *     only after "Turn off"; turning it ON calls `onChange` at once;
 *   - a key in `snapshot.modified` shows `setting-modified-<key>` ("Modified")
 *     and a "Reset <label> to default" button ⇒ `onReset([key])`;
 *   - `!snapshot.writable` ⇒ every control and reset button disabled +
 *     `settings-readonly` note; warnings listed in `settings-warnings` via
 *     `warningText`; `error` (non-null) shown in `settings-error`;
 *   - every string is rendered as a text node (keys from the file are data).
 */
import type { SettingKey, SettingsPatch, SettingsSnapshot } from "../../lib/settings/settings";

export const FORCE_DELETE_HINT = 'Force delete always requires typing "force delete".';
export const SETTINGS_READONLY_TEXT = "Settings are read-only — changes cannot be saved";

export type SettingsPanelProps = {
  snapshot: SettingsSnapshot;
  onChange: (patch: SettingsPatch) => void;
  onReset: (keys: SettingKey[]) => void;
  onClose: () => void;
  /** Last failed write (IpcError message) as plain text; `null`/absent = none. */
  error?: string | null;
};

export default function SettingsPanel(props: SettingsPanelProps) {
  void props;
  return null;
}
