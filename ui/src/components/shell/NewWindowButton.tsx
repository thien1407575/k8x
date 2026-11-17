/**
 * CS-23-4 — titlebar "New window" button (DECISIONS #36: SVG icon, no emoji).
 * The shortcut is shown in the tooltip; the click handler is the caller's.
 */
type NewWindowButtonProps = {
  onClick: () => void;
  /** Display label of the bound shortcut (e.g. "Ctrl+Shift+N"), or null. */
  shortcut: string | null;
};

export default function NewWindowButton({ onClick, shortcut }: NewWindowButtonProps) {
  return (
    <button
      type="button"
      data-testid="new-window-button"
      aria-label="New window"
      title={shortcut !== null ? `New window (${shortcut})` : "New window"}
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
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="2" y="3" width="12" height="10" rx="1.5" />
        <path d="M8 6v4M6 8h4" />
      </svg>
    </button>
  );
}
