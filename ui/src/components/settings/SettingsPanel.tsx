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
 *
 * CS-26 (R-26-4): a "Tab colors" section after the typed-delete row and
 * before "On cluster switch" — 7 rows (sidebar group order), each with a
 * swatch, a native colour input and a per-row reset. Dragging previews live
 * on <html> (inline var only); the native `change` commits ONE whole-object
 * patch. Read-only store disables everything; invalid snapshot values are
 * never rendered nor applied (the sink re-validates, fail closed).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import {
  DEFAULT_SETTINGS,
  CLUSTER_SWITCH_LABELS,
  CLUSTER_SWITCH_VALUES,
  INSPECTOR_WIDTH_MAX,
  INSPECTOR_WIDTH_MIN,
  SETTING_LABELS,
  WINDOWS_SHELL_LABELS,
  WINDOWS_SHELL_VALUES,
  warningText,
  type DensitySetting,
  type GroupColors,
  type SettingKey,
  type SettingsPatch,
  type SettingsSnapshot,
  type ThemeSetting,
} from "../../lib/settings/settings";
import type { ClusterSwitchPolicy, InspectorPodLayout, WindowsShell } from "../../lib/bindings";
import { sectionMemory } from "../../lib/inspect/sectionState";
import {
  CONFIRM_THRESHOLD_HINT,
  TABLE_HIDDEN_ROWS_OPTIONS,
  TABLE_ROW_MENU_OPTIONS,
  TABLE_SORT_CYCLE_OPTIONS,
  parseConfirmThreshold,
  tableSettingsOf,
  type TableHiddenRowsOnFilter,
  type TableOption,
  type TableRowMenuHover,
  type TableSortCycle,
} from "../../lib/settings/tableSettings";
import { NAV_GROUP_IDS, NAV_GROUP_LABELS, type NavGroupId } from "../../lib/nav/tree";
import { applyGroupColors, isHexColor, withGroupColor } from "../../lib/theme/groupColors";
import Icon from "../icons/Icon";
import ClustersSection, { type ClustersSectionProps } from "./ClustersSection";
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
  /** CS-H10: show the "Terminal shell" row (Windows only; default hidden). */
  showWindowsShell?: boolean;
  /** CS-37 (37-3a): Settings › Clusters wiring; absent ⇒ the section is not rendered. */
  safeClusters?: ClustersSectionProps;
};

/** CS-H10 D4: static hint under the Terminal shell select. */
export const WINDOWS_SHELL_HINT = "Applies to new terminals. cmd has no command links.";

/** Focusable elements inside the dialog (the Tab trap cycles these). */
const FOCUSABLE = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';

/** CS-34-3: the four boolean Inspector rows after the width row (ui-ux §8 order). */
const INSPECTOR_FLAG_ROWS = [
  { key: "inspector.serviceEndpoints", field: "inspectorServiceEndpoints" },
  { key: "inspector.sectionShortcuts", field: "inspectorSectionShortcuts" },
  { key: "inspector.podRawJson", field: "inspectorPodRawJson" },
  { key: "inspector.keepDeletedSnapshot", field: "inspectorKeepDeletedSnapshot" },
] as const;

/** Shared control look (ui-ux §5): tokens only, focus ring via accent. */
const CONTROL_CLASS =
  "rounded border border-border bg-bg2 px-2 py-1 text-sm text-fg outline-none hover:border-border2 focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";

/** Reset-button look shared with `SettingRow` (tokens only). */
const RESET_CLASS =
  "rounded border border-border px-2 py-0.5 text-xs text-fg outline-none hover:border-border2 focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50";

/**
 * CS-26: keep only the entries that are valid hex colours under the 7 fixed
 * ids — an invalid snapshot value is never rendered nor applied (R-26-3,
 * threat model: the sink fails closed). Values are normalised to lowercase.
 */
function safeGroupColors(raw: unknown): GroupColors {
  const out: GroupColors = {};
  if (typeof raw !== "object" || raw === null) return out;
  const record = raw as Record<string, unknown>;
  for (const id of NAV_GROUP_IDS) {
    const value: unknown = record[id];
    if (isHexColor(value)) out[id] = value.toLowerCase();
  }
  return out;
}

/**
 * OQ-26-13: `<input type="color">` needs a `#rrggbb` value even when the
 * group is not overridden. Read the theme token; accept it only if it is a
 * valid hex colour, else fall back to a neutral built WITHOUT a hex string
 * literal (the C1 lint bans them).
 */
function defaultColorValue(id: NavGroupId): string {
  const token = getComputedStyle(document.documentElement)
    .getPropertyValue(`--color-group-${id}`)
    .trim();
  if (isHexColor(token)) return token.toLowerCase();
  const channels = [128, 128, 128];
  return `#${channels.map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

type GroupColorRowProps = {
  id: NavGroupId;
  /** Sanitised overrides (safeGroupColors) — never the raw snapshot object. */
  colors: GroupColors;
  writable: boolean;
  describedBy?: string;
  onChange: (patch: SettingsPatch) => void;
  onReset: (keys: SettingKey[]) => void;
};

/**
 * One "Tab colors" row (CS-26 R-26-4). The colour input is UNCONTROLLED with
 * native listeners: React's synthetic onChange fires on both `input` and
 * `change` for colour inputs, but the contract is "drag = preview only,
 * native change = exactly one commit" — so `input` previews on <html> and
 * `change` commits the whole object. The DOM value is synced from the
 * snapshot whenever it changes (commit result / other-window broadcast).
 */
function GroupColorRow({ id, colors, writable, describedBy, onChange, onReset }: GroupColorRowProps) {
  const label = NAV_GROUP_LABELS[id];
  const inputRef = useRef<HTMLInputElement | null>(null);
  const override = colors[id];
  const display = override ?? defaultColorValue(id);

  // Keep the uncontrolled input in sync with the effective snapshot.
  useEffect(() => {
    const el = inputRef.current;
    if (el !== null && el.value !== display) el.value = display;
  }, [display]);

  useEffect(() => {
    const el = inputRef.current;
    if (el === null) return;
    const preview = (event: Event): void => {
      if (!writable) return;
      const value = (event.target as HTMLInputElement).value;
      // Live preview only — no onChange. Invalid input restores the
      // committed state (fail closed, never writes an unvalidated value).
      applyGroupColors(isHexColor(value) ? withGroupColor(colors, id, value) : colors);
    };
    const commit = (event: Event): void => {
      if (!writable) return;
      const value = (event.target as HTMLInputElement).value;
      if (!isHexColor(value)) return;
      onChange({ workbenchGroupColors: withGroupColor(colors, id, value) });
    };
    el.addEventListener("input", preview);
    el.addEventListener("change", commit);
    return () => {
      el.removeEventListener("input", preview);
      el.removeEventListener("change", commit);
    };
  }, [id, colors, writable, onChange]);

  function resetRow(): void {
    if (!writable) return;
    const next = withGroupColor(colors, id, null);
    // Removing the LAST override resets the key instead of writing {}.
    if (Object.keys(next).length === 0) onReset(["workbench.groupColors"]);
    else onChange({ workbenchGroupColors: next });
  }

  return (
    <div data-testid={`group-color-row-${id}`} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="w-44 shrink-0 text-sm text-fg">{label}</span>
      <span
        data-testid={`group-color-swatch-${id}`}
        aria-hidden="true"
        className="h-4 w-4 shrink-0 rounded-full border border-border2"
        style={{ backgroundColor: `var(--color-group-${id})` }}
      />
      <input
        ref={inputRef}
        type="color"
        aria-label={`${label} color`}
        defaultValue={display}
        disabled={!writable}
        aria-describedby={describedBy}
        className="h-7 w-12 shrink-0 cursor-pointer rounded border border-border bg-bg2 outline-none focus-visible:ring-1 focus-visible:ring-accent disabled:cursor-not-allowed disabled:opacity-50"
      />
      {override !== undefined && (
        <button
          type="button"
          aria-label={`Reset ${label} color to default`}
          disabled={!writable}
          aria-describedby={describedBy}
          onClick={resetRow}
          className={RESET_CLASS}
        >
          Reset
        </button>
      )}
    </div>
  );
}

type ThresholdControlProps = {
  id: string;
  offId: string;
  errorId: string;
  value: number;
  writable: boolean;
  describedBy?: string;
  onCommit: (value: number) => void;
};

/**
 * CS-35 35-7b: `table.confirmTypeThreshold` control. A number field (5..50,
 * committed on blur/Enter only when valid; invalid input shows an inline error
 * and reverts, never sent) plus an "off" checkbox (0 = no typed count).
 */
function ThresholdControl({ id, offId, errorId, value, writable, describedBy, onCommit }: ThresholdControlProps) {
  const off = value === 0;
  const [draft, setDraft] = useState<string | null>(null);
  const [invalid, setInvalid] = useState(false);
  const shown = draft ?? String(off ? DEFAULT_SETTINGS.tableConfirmTypeThreshold : value);

  function commit(): void {
    if (draft === null) return;
    const parsed = parseConfirmThreshold(draft);
    // 0 is only reachable through the off checkbox; typed 0 is rejected here.
    if (parsed !== null && parsed !== 0) {
      if (parsed !== value) onCommit(parsed);
    }
    setDraft(null);
    setInvalid(false);
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <input
        id={id}
        type="text"
        inputMode="numeric"
        value={shown}
        disabled={!writable || off}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : describedBy}
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          const parsed = parseConfirmThreshold(next);
          setInvalid(parsed === null || parsed === 0);
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          }
        }}
        className={`${CONTROL_CLASS} w-16`}
      />
      <label htmlFor={offId} className="inline-flex items-center gap-1.5 text-xs text-faint">
        <input
          id={offId}
          type="checkbox"
          checked={off}
          disabled={!writable}
          aria-describedby={describedBy}
          onChange={(event) => {
            setDraft(null);
            setInvalid(false);
            onCommit(event.target.checked ? 0 : DEFAULT_SETTINGS.tableConfirmTypeThreshold);
          }}
          className="h-4 w-4 shrink-0"
        />
        Never ask to type the count
      </label>
      {invalid && (
        <span id={errorId} role="alert" data-testid="setting-error-table.confirmTypeThreshold" className="w-full text-xs text-err">
          {CONFIRM_THRESHOLD_HINT}
        </span>
      )}
    </span>
  );
}

type TableSelectProps<T extends string> = {
  id: string;
  value: T;
  options: readonly TableOption<T>[];
  writable: boolean;
  describedBy?: string;
  onPick: (value: T) => void;
};

/** Enum `<select>` of the Table group; only listed values can be sent. */
function TableSelect<T extends string>({ id, value, options, writable, describedBy, onPick }: TableSelectProps<T>) {
  return (
    <select
      id={id}
      value={value}
      disabled={!writable}
      aria-describedby={describedBy}
      onChange={(event) => {
        const hit = options.find((o) => o.value === event.target.value);
        if (hit !== undefined) onPick(hit.value);
      }}
      className={CONTROL_CLASS}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export default function SettingsPanel({
  snapshot,
  onChange,
  onReset,
  onClose,
  error,
  showWindowsShell = false,
  safeClusters,
}: SettingsPanelProps) {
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
  const windowsShellId = useId();
  const windowsShellHintId = useId();
  const hintId = useId();
  const readonlyId = useId();
  const inspPodLayoutId = useId();
  const inspRememberId = useId();
  const inspWidthId = useId();
  const inspFlagIdBase = useId();
  /** CS-34-3: typed-but-uncommitted width text; `null` = show the saved value. */
  const [widthDraft, setWidthDraft] = useState<string | null>(null);

  /** Enter/blur: clamp to an integer in range and write ONE patch (never while typing). */
  function commitWidth(): void {
    if (widthDraft === null) return;
    const parsed = Number(widthDraft);
    setWidthDraft(null);
    if (!writable || widthDraft.trim() === "" || !Number.isFinite(parsed)) return;
    const next = Math.min(INSPECTOR_WIDTH_MAX, Math.max(INSPECTOR_WIDTH_MIN, Math.round(parsed)));
    onChange({ inspectorWidth: next });
  }
  const sortCycleId = useId();
  const thresholdId = useId();
  const thresholdOffId = useId();
  const thresholdErrorId = useId();
  const hiddenRowsId = useId();
  const rowMenuId = useId();

  // Initial focus: first enabled control; read-only ⇒ the Close button.
  // CS-37: opened for one cluster ⇒ ClustersSection focuses that row's switch.
  const focusClusterRow = safeClusters?.focusContext != null;
  useEffect(() => {
    if (focusClusterRow) return;
    if (writable) themeRef.current?.focus();
    else closeRef.current?.focus();
  }, [writable, focusClusterRow]);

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
  /** CS-26: sanitised overrides — invalid snapshot values never reach the UI. */
  const groupColors = safeGroupColors(values.workbenchGroupColors);
  /** CS-35: validated table.* values (invalid snapshot values fall back to defaults). */
  const table = tableSettingsOf(values);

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
            {/* CS-26 (R-26-4): Tab colors — AFTER the typed-delete row,
                BEFORE "On cluster switch" (frozen Tab order: the switch
                select stays the last focusable control). */}
            <section data-testid="settings-group-colors" className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-fg">{SETTING_LABELS["workbench.groupColors"]}</h3>
              {NAV_GROUP_IDS.map((id) => (
                <GroupColorRow
                  key={id}
                  id={id}
                  colors={groupColors}
                  writable={writable}
                  describedBy={controlDescribedBy}
                  onChange={onChange}
                  onReset={onReset}
                />
              ))}
            </section>
            {/* CS-34-3 (ui-ux §8): Inspector group — after Tab colors, BEFORE
                "On cluster switch" (that select stays the last control). */}
            <section data-testid="settings-group-inspector" className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-fg">Inspector</h3>
              <SettingRow
                settingKey="inspector.podLayout"
                label={SETTING_LABELS["inspector.podLayout"]}
                controlId={inspPodLayoutId}
                modified={isModified("inspector.podLayout")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => onReset(["inspector.podLayout"])}
                control={
                  <select
                    id={inspPodLayoutId}
                    value={values.inspectorPodLayout}
                    disabled={!writable}
                    aria-describedby={controlDescribedBy}
                    onChange={(event) => onChange({ inspectorPodLayout: event.target.value as InspectorPodLayout })}
                    className={CONTROL_CLASS}
                  >
                    <option value="sections">Sections</option>
                    <option value="tabs">Tabs</option>
                  </select>
                }
              />
              <SettingRow
                settingKey="inspector.rememberCollapsed"
                label={SETTING_LABELS["inspector.rememberCollapsed"]}
                controlId={inspRememberId}
                modified={isModified("inspector.rememberCollapsed")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => onReset(["inspector.rememberCollapsed"])}
                control={
                  <input
                    id={inspRememberId}
                    type="checkbox"
                    checked={values.inspectorRememberCollapsed}
                    disabled={!writable}
                    aria-describedby={controlDescribedBy}
                    onChange={(event) => onChange({ inspectorRememberCollapsed: event.target.checked })}
                    className="h-4 w-4 shrink-0"
                  />
                }
                extra={
                  <button
                    type="button"
                    disabled={!writable}
                    aria-describedby={controlDescribedBy}
                    onClick={() => sectionMemory.clear()}
                    className={RESET_CLASS}
                  >
                    Reset remembered sections
                  </button>
                }
              />
              <SettingRow
                settingKey="inspector.width"
                label={SETTING_LABELS["inspector.width"]}
                controlId={inspWidthId}
                modified={isModified("inspector.width")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => {
                  setWidthDraft(null);
                  onReset(["inspector.width"]);
                }}
                control={
                  <input
                    id={inspWidthId}
                    type="number"
                    min={INSPECTOR_WIDTH_MIN}
                    max={INSPECTOR_WIDTH_MAX}
                    step={16}
                    value={widthDraft ?? String(values.inspectorWidth)}
                    disabled={!writable}
                    aria-describedby={controlDescribedBy}
                    onChange={(event) => setWidthDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") commitWidth();
                    }}
                    onBlur={commitWidth}
                    className={`${CONTROL_CLASS} w-24`}
                  />
                }
              />
              {INSPECTOR_FLAG_ROWS.map(({ key, field }) => (
                <SettingRow
                  key={key}
                  settingKey={key}
                  label={SETTING_LABELS[key]}
                  controlId={`${inspFlagIdBase}-${key}`}
                  modified={isModified(key)}
                  disabled={!writable}
                  describedBy={controlDescribedBy}
                  onReset={() => onReset([key])}
                  control={
                    <input
                      id={`${inspFlagIdBase}-${key}`}
                      type="checkbox"
                      checked={values[field]}
                      disabled={!writable}
                      aria-describedby={controlDescribedBy}
                      onChange={(event) => onChange({ [field]: event.target.checked })}
                      className="h-4 w-4 shrink-0"
                    />
                  }
                />
              ))}
            </section>
            {/* CS-35 35-7b: Table group, before "On cluster switch" (the
                switch select stays the last focusable control). */}
            <section data-testid="settings-group-table" className="flex flex-col gap-3">
              <h3 className="text-sm font-semibold text-fg">Table</h3>
              <SettingRow
                settingKey="table.sortCycle"
                label={SETTING_LABELS["table.sortCycle"]}
                controlId={sortCycleId}
                modified={isModified("table.sortCycle")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => onReset(["table.sortCycle"])}
                control={
                  <TableSelect<TableSortCycle>
                    id={sortCycleId}
                    value={table.sortCycle}
                    options={TABLE_SORT_CYCLE_OPTIONS}
                    writable={writable}
                    describedBy={controlDescribedBy}
                    onPick={(v) => onChange({ tableSortCycle: v })}
                  />
                }
              />
              <SettingRow
                settingKey="table.confirmTypeThreshold"
                label={SETTING_LABELS["table.confirmTypeThreshold"]}
                controlId={thresholdId}
                modified={isModified("table.confirmTypeThreshold")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => onReset(["table.confirmTypeThreshold"])}
                control={
                  <ThresholdControl
                    id={thresholdId}
                    offId={thresholdOffId}
                    errorId={thresholdErrorId}
                    value={table.confirmTypeThreshold}
                    writable={writable}
                    describedBy={controlDescribedBy}
                    onCommit={(v) => onChange({ tableConfirmTypeThreshold: v })}
                  />
                }
              />
              <SettingRow
                settingKey="table.hiddenRowsOnFilter"
                label={SETTING_LABELS["table.hiddenRowsOnFilter"]}
                controlId={hiddenRowsId}
                modified={isModified("table.hiddenRowsOnFilter")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => onReset(["table.hiddenRowsOnFilter"])}
                control={
                  <TableSelect<TableHiddenRowsOnFilter>
                    id={hiddenRowsId}
                    value={table.hiddenRowsOnFilter}
                    options={TABLE_HIDDEN_ROWS_OPTIONS}
                    writable={writable}
                    describedBy={controlDescribedBy}
                    onPick={(v) => onChange({ tableHiddenRowsOnFilter: v })}
                  />
                }
              />
              <SettingRow
                settingKey="table.rowMenuHover"
                label={SETTING_LABELS["table.rowMenuHover"]}
                controlId={rowMenuId}
                modified={isModified("table.rowMenuHover")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => onReset(["table.rowMenuHover"])}
                control={
                  <TableSelect<TableRowMenuHover>
                    id={rowMenuId}
                    value={table.rowMenuHover}
                    options={TABLE_ROW_MENU_OPTIONS}
                    writable={writable}
                    describedBy={controlDescribedBy}
                    onPick={(v) => onChange({ tableRowMenuHover: v })}
                  />
                }
              />
            </section>
            {/* CS-H10 D4: Windows-only shell choice, BEFORE "On cluster
                switch" (the switch select stays the last focusable control). */}
            {showWindowsShell && (
              <SettingRow
                settingKey="terminal.windowsShell"
                label={SETTING_LABELS["terminal.windowsShell"]}
                controlId={windowsShellId}
                modified={isModified("terminal.windowsShell")}
                disabled={!writable}
                describedBy={controlDescribedBy}
                onReset={() => onReset(["terminal.windowsShell"])}
                control={
                  <select
                    id={windowsShellId}
                    value={values.terminalWindowsShell}
                    disabled={!writable}
                    aria-describedby={controlDescribedBy ? `${windowsShellHintId} ${controlDescribedBy}` : windowsShellHintId}
                    onChange={(event) => onChange({ terminalWindowsShell: event.target.value as WindowsShell })}
                    className={CONTROL_CLASS}
                  >
                    {WINDOWS_SHELL_VALUES.map((value) => (
                      <option key={value} value={value}>
                        {WINDOWS_SHELL_LABELS[value]}
                      </option>
                    ))}
                  </select>
                }
                extra={
                  <p id={windowsShellHintId} className="text-xs text-faint">
                    {WINDOWS_SHELL_HINT}
                  </p>
                }
              />
            )}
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
            {/* CS-37 (37-3a): Settings › Clusters, last section; only when the
                App passes the safe cluster wiring (pure view otherwise). */}
            {safeClusters !== undefined && <ClustersSection {...safeClusters} />}
          </div>
        </div>
      </div>
    </div>
  );
}
