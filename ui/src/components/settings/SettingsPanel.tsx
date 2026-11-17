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
 *
 * Focus (ui-ux §5, design-review R2 — the CheatSheet Tab trap): initial
 * focus = first enabled control (Theme select), read-only ⇒ Close button;
 * Tab cycles inside the dialog; the weaken confirm takes focus to "Keep on"
 * and returns it to the checkbox; Escape with the confirm open acts as
 * "Keep on" first (ui-ux Q-U3 proposal). A broadcast that turns typed
 * delete off (or makes the store read-only) dismisses a pending confirm.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  CLUSTER_SWITCH_LABELS,
  CLUSTER_SWITCH_VALUES,
  SETTING_LABELS,
  warningText,
  type DensitySetting,
  type SettingKey,
  type SettingsPatch,
  type SettingsSnapshot,
  type ThemeSetting,
} from "../../lib/settings/settings";
import type { ClusterSwitchPolicy } from "../../lib/bindings";
import Icon from "../icons/Icon";
import SettingRow from "./SettingRow";
import WeakenConfirm from "./WeakenConfirm";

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

/** Focusable elements inside the dialog (the Tab trap cycles these). */
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** Shared control look (ui-ux §5): tokens only, focus ring via accent. */
const CONTROL_CLASS =
  "rounded border border-border bg-bg2 px-2 py-1 text-sm text-fg outline-none hover:border-border2 focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";

export default function SettingsPanel({ snapshot, onChange, onReset, onClose, error }: SettingsPanelProps) {
  const { values, modified, warnings, writable } = snapshot;
  /** The ONLY local state (ui-ux §3): a typed-delete-OFF confirm is pending. */
  const [weakenPending, setWeakenPending] = useState(false);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const themeRef = useRef<HTMLSelectElement | null>(null);
  const checkboxRef = useRef<HTMLInputElement | null>(null);
  const themeId = useId();
  const densityId = useId();
  const typedId = useId();
  const clusterSwitchId = useId();
  const hintId = useId();
  const readonlyId = useId();

  // Initial focus: first enabled control; read-only ⇒ the Close button.
  useEffect(() => {
    if (writable) themeRef.current?.focus();
    else closeRef.current?.focus();
  }, [writable]);

  // A broadcast that already turned typed delete off (or locked the store)
  // makes a pending confirm moot — dismiss it (ui-ux Q-U3 proposal).
  useEffect(() => {
    if (weakenPending && (!values.confirmTypedDelete || !writable)) setWeakenPending(false);
  }, [weakenPending, values.confirmTypedDelete, writable]);

  function keepTypedDelete(): void {
    setWeakenPending(false);
    checkboxRef.current?.focus();
  }

  function turnOffTypedDelete(): void {
    setWeakenPending(false);
    checkboxRef.current?.focus();
    onChange({ confirmTypedDelete: false });
  }

  function onTypedDeleteToggle(checked: boolean): void {
    if (!writable) return;
    if (checked) {
      // Turning it ON applies at once (design D11).
      onChange({ confirmTypedDelete: true });
      return;
    }
    // OFF needs the inline confirm; a second click while it is open is a
    // no-op (ui-ux Q-U3 proposal).
    if (!weakenPending) setWeakenPending(true);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      // Consumed here — the App's window listener must never see it.
      event.preventDefault();
      event.stopPropagation();
      if (weakenPending) {
        keepTypedDelete();
        return;
      }
      onClose();
      return;
    }
    if (event.key === "Tab") {
      // Modal: Tab cycles inside the dialog (CheatSheet pattern, R2).
      event.preventDefault();
      event.stopPropagation();
      const root = dialogRef.current;
      if (root === null) return;
      const focusables = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => !el.hasAttribute("disabled"),
      );
      if (focusables.length === 0) return;
      const current = focusables.indexOf(document.activeElement as HTMLElement);
      const delta = event.shiftKey ? -1 : 1;
      const next = current < 0 ? 0 : (current + delta + focusables.length) % focusables.length;
      focusables[next]?.focus();
    }
  }

  const isModified = (key: SettingKey): boolean => modified.includes(key);
  const controlDescribedBy = writable ? undefined : readonlyId;

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-bg/70 pt-[12vh]">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        data-testid="settings-panel"
        onKeyDown={onKeyDown}
        className="flex max-h-[70vh] w-full max-w-xl flex-col rounded border border-border2 bg-panel shadow-xl shadow-bg/60"
      >
        <header className="flex items-center justify-between border-b border-border px-4 py-2.5">
          <h2 className="text-sm font-semibold text-fg">Settings</h2>
          <button
            ref={closeRef}
            type="button"
            aria-label="Close settings"
            onClick={onClose}
            className="rounded px-1.5 py-0.5 text-faint outline-none transition-colors hover:text-fg focus-visible:ring-1 focus-visible:ring-accent"
          >
            <Icon name="close" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {error != null && error !== "" && (
            <div
              data-testid="settings-error"
              role="alert"
              className="mb-3 flex items-start gap-2 rounded border border-err/40 bg-err/10 px-3 py-2 text-xs text-err"
            >
              <Icon name="error" className="shrink-0" /><span className="break-words">{error}</span>
            </div>
          )}
          {!writable && (
            <div
              data-testid="settings-readonly"
              role="status"
              id={readonlyId}
              className="mb-3 flex items-start gap-2 rounded border border-border2 bg-bg2 px-3 py-2 text-xs text-muted"
            >
              <Icon name="info" className="shrink-0" /><span>{SETTINGS_READONLY_TEXT}</span>
            </div>
          )}
          {warnings.length > 0 && (
            <ul data-testid="settings-warnings" className="mb-3 flex flex-col gap-1.5">
              {warnings.map((warning, index) => (
                <li key={index} className="flex items-start gap-2 text-xs text-warn">
                  <Icon name="warning" className="shrink-0" /><span className="break-words">{warning.kind === "unknownKey" ? (
                    <>
                      Unknown setting "<span className="mono">{warning.key}</span>" ignored
                    </>
                  ) : (
                    warningText(warning)
                  )}</span>
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-4">
            <SettingRow
              settingKey="workbench.theme"
              label={SETTING_LABELS["workbench.theme"]}
              controlId={themeId}
              modified={isModified("workbench.theme")}
              disabled={!writable}
              describedBy={controlDescribedBy}
              onReset={() => onReset(["workbench.theme"])}
              control={
                <select
                  ref={themeRef}
                  id={themeId}
                  value={values.workbenchTheme}
                  disabled={!writable}
                  aria-describedby={controlDescribedBy}
                  onChange={(event) => onChange({ workbenchTheme: event.target.value as ThemeSetting })}
                  className={CONTROL_CLASS}
                >
                  <option value="auto">Auto (follow system)</option>
                  <option value="k8x-dark">Dark</option>
                  <option value="k8x-light">Light</option>
                </select>
              }
            />
            <SettingRow
              settingKey="table.density"
              label={SETTING_LABELS["table.density"]}
              controlId={densityId}
              modified={isModified("table.density")}
              disabled={!writable}
              describedBy={controlDescribedBy}
              onReset={() => onReset(["table.density"])}
              control={
                <select
                  id={densityId}
                  value={values.tableDensity}
                  disabled={!writable}
                  aria-describedby={controlDescribedBy}
                  onChange={(event) => onChange({ tableDensity: event.target.value as DensitySetting })}
                  className={CONTROL_CLASS}
                >
                  <option value="compact">Compact</option>
                  <option value="comfortable">Comfortable</option>
                </select>
              }
            />
            <SettingRow
              settingKey="confirm.typedDelete"
              label={SETTING_LABELS["confirm.typedDelete"]}
              controlId={typedId}
              modified={isModified("confirm.typedDelete")}
              disabled={!writable}
              describedBy={controlDescribedBy}
              onReset={() => onReset(["confirm.typedDelete"])}
              control={
                <input
                  ref={checkboxRef}
                  id={typedId}
                  type="checkbox"
                  checked={values.confirmTypedDelete}
                  disabled={!writable}
                  aria-describedby={writable ? hintId : `${hintId} ${readonlyId}`}
                  onChange={(event) => onTypedDeleteToggle(event.target.checked)}
                  className="h-4 w-4 shrink-0"
                />
              }
              extra={weakenPending ? <WeakenConfirm onKeep={keepTypedDelete} onTurnOff={turnOffTypedDelete} /> : undefined}
            />
            {/* The hint lives OUTSIDE the checkbox label (accessible name
                stays exact) and is linked via aria-describedby (ui-ux §6). */}
            <p id={hintId} className="text-xs text-faint">
              {FORCE_DELETE_HINT}
            </p>
            <SettingRow
              settingKey="window.onClusterSwitch"
              label={SETTING_LABELS["window.onClusterSwitch"]}
              controlId={clusterSwitchId}
              modified={isModified("window.onClusterSwitch")}
              disabled={!writable}
              describedBy={controlDescribedBy}
              onReset={() => onReset(["window.onClusterSwitch"])}
              control={
                <select
                  id={clusterSwitchId}
                  value={values.windowOnClusterSwitch}
                  disabled={!writable}
                  aria-describedby={controlDescribedBy}
                  onChange={(event) =>
                    onChange({ windowOnClusterSwitch: event.target.value as ClusterSwitchPolicy })
                  }
                  className={CONTROL_CLASS}
                >
                  {CLUSTER_SWITCH_VALUES.map((value) => (
                    <option key={value} value={value}>
                      {CLUSTER_SWITCH_LABELS[value]}
                    </option>
                  ))}
                </select>
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
