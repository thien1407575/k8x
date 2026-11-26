/**
 * One settings row (CS-07-2, internal to the Settings panel — approved
 * `ui-ux.md` §3): label + control + optional extra content (the weaken
 * confirm) + the "Modified" chip and Reset button for a file-backed key.
 * DOM order = focus order (ui-ux §5): control → extra → chip → Reset.
 * Tokens only; every string is a text node.
 */
import type { ReactNode } from "react";
import type { SettingKey } from "../../lib/settings/settings";
import { splitHighlight } from "../../lib/settings/settingsIndex";
import IconButton from "../icons/IconButton";

export type SettingRowProps = {
  settingKey: SettingKey;
  /** Row label = the control's accessible name (`SETTING_LABELS`). */
  label: string;
  /** `id` of the labelled control. */
  controlId: string;
  /** Key is in `snapshot.modified` ⇒ chip + Reset button. */
  modified: boolean;
  disabled: boolean;
  /** Read-only note id — disabled controls say why (ui-ux §5 checklist). */
  describedBy?: string;
  onReset: () => void;
  control: ReactNode;
  /** Between control and chip/Reset (the typed-delete weaken confirm). */
  extra?: ReactNode;
  /** CS-52: active search query — matched text in the label is wrapped in `<mark>`. */
  query?: string;
  /** CS-52: the row does not match the search ⇒ `hidden` (stays mounted). */
  hidden?: boolean;
};

export default function SettingRow({
  settingKey,
  label,
  controlId,
  modified,
  disabled,
  describedBy,
  onReset,
  control,
  extra,
  query = "",
  hidden = false,
}: SettingRowProps) {
  return (
    <div hidden={hidden} className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <label htmlFor={controlId} className="w-44 shrink-0 text-sm text-fg">
        {splitHighlight(label, query).map((part, index) =>
          part.match ? (
            <mark key={index} className="rounded-sm bg-accent/25 text-fg">
              {part.text}
            </mark>
          ) : (
            part.text
          ),
        )}
      </label>
      {control}
      {extra}
      {modified && (
        <span className="ml-auto inline-flex items-center gap-2">
          <span
            data-testid={`setting-modified-${settingKey}`}
            className="rounded border border-border2 px-1.5 py-0.5 text-2xs text-faint"
          >
            Modified
          </span>
          <IconButton
            icon="undo"
            label={`Reset ${label} to default`}
            disabled={disabled}
            aria-describedby={describedBy}
            onClick={onReset}
          />
        </span>
      )}
    </div>
  );
}
