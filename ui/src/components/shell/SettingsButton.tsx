/**
 * CS-H9 (openspec/changes/cs-h9-gear-sidebar-resize D1) — titlebar gear button
 * that opens Settings (the caller dispatches `workbench.openSettings`, source
 * `menu`). Icon-only with an accessible name; SVG, no emoji (DECISIONS #36);
 * same look and focus ring as NewTerminalButton.
 */
type SettingsButtonProps = {
  onClick: () => void;
  /** Display label of the bound shortcut (e.g. "Ctrl+,"); empty = none. */
  shortcut: string;
};

export default function SettingsButton({ onClick, shortcut }: SettingsButtonProps) {
  return (
    <button
      type="button"
      data-testid="settings-button"
      aria-label="Settings"
      title={shortcut === "" ? "Settings" : `Settings (${shortcut})`}
      aria-keyshortcuts={shortcut === "" ? undefined : shortcut}
      onClick={onClick}
      className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border border-border bg-panel text-muted outline-none hover:text-fg focus:border-accent"
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="14"
        height="14"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <circle cx="8" cy="8" r="2.2" />
        <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.15 1.15M11.45 11.45l1.15 1.15M3.4 12.6l1.15-1.15M11.45 4.55l1.15-1.15" />
        <circle cx="8" cy="8" r="4.6" />
      </svg>
    </button>
  );
}
