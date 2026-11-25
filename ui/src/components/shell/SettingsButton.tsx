/**
 * CS-H9 (openspec/changes/cs-h9-gear-sidebar-resize D1) — titlebar gear button
 * that opens Settings (the caller dispatches `workbench.openSettings`, source
 * `menu`). Icon-only with an accessible name; SVG, no emoji (DECISIONS #36);
 * same look and focus ring as NewTerminalButton.
 */
import { IconButton } from "../icons/IconButton";

type SettingsButtonProps = {
  onClick: () => void;
  /** Display label of the bound shortcut (e.g. "Ctrl+,"); empty = none. */
  shortcut: string;
};

export default function SettingsButton({ onClick, shortcut }: SettingsButtonProps) {
  return (
    <IconButton
      icon="settings"
      label="Settings"
      shortcut={shortcut === "" ? undefined : shortcut}
      data-testid="settings-button"
      aria-keyshortcuts={shortcut === "" ? undefined : shortcut}
      onClick={onClick}
    />
  );
}
