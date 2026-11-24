/**
 * CS-26-5 — titlebar "Terminal" button (R-26-8, ui-ux.md "Terminal button").
 * Opens a NEW bottom-panel terminal on the window's context (the caller
 * dispatches `workbench.newTerminal`). The chord is shown in the tooltip and
 * exposed via `aria-keyshortcuts`; disabled without a connected cluster.
 * SVG icon, no emoji (DECISIONS #36); same focus ring as NewWindowButton.
 */
import { SAFE_REASON } from "../../lib/safeCluster/writeGate";
import { SAFE_DISABLED_CLASS, useSafeNudge } from "../mutation/ResourceActions";

type NewTerminalButtonProps = {
  onClick: () => void;
  disabled: boolean;
  /** Display label of the bound shortcut (e.g. "Ctrl+`"). */
  shortcut: string;
  /**
   * CS-37 (37-3b): this window's cluster is safe ⇒ no terminal can be created.
   * The button stays visible and focusable (`aria-disabled`), described by the
   * one reason (SAFE_REASON); a click only announces it. The Settings link is
   * on the status bar item (37-3a) and on the terminal notice.
   */
  safeCluster?: boolean;
};

export default function NewTerminalButton({ onClick, disabled, shortcut, safeCluster = false }: NewTerminalButtonProps) {
  const { nudge, live } = useSafeNudge();
  return (
    <>
    <button
      type="button"
      data-testid="new-terminal-button"
      title={safeCluster ? SAFE_REASON : `New terminal (${shortcut})`}
      aria-keyshortcuts={safeCluster ? undefined : shortcut}
      aria-disabled={safeCluster ? true : undefined}
      aria-describedby={safeCluster ? "new-terminal-safe-reason" : undefined}
      disabled={disabled}
      onClick={safeCluster ? nudge : onClick}
      className={`inline-flex h-6 shrink-0 items-center gap-1 rounded border border-border bg-panel px-1.5 text-xs text-muted outline-none hover:text-fg focus:border-accent disabled:cursor-not-allowed disabled:opacity-50 ${
        safeCluster ? SAFE_DISABLED_CLASS : ""
      }`}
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
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path d="M4.5 6l2 2-2 2M8.5 10h3" />
      </svg>
      Terminal
    </button>
    {safeCluster && (
      <span id="new-terminal-safe-reason" className="sr-only">
        {SAFE_REASON}
      </span>
    )}
    {safeCluster && live}
    </>
  );
}
