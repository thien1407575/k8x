/**
 * CS-26-5 — titlebar "Terminal" button (R-26-8, ui-ux.md "Terminal button").
 * Opens a NEW bottom-panel terminal on the window's context (the caller
 * dispatches `workbench.newTerminal`). The chord is shown in the tooltip and
 * exposed via `aria-keyshortcuts`; disabled without a connected cluster.
 * SVG icon, no emoji (DECISIONS #36); same focus ring as NewWindowButton.
 */
import { SAFE_REASON } from "../../lib/safeCluster/writeGate";
import { useSafeNudge } from "../mutation/ResourceActions";
import { IconButton } from "../icons/IconButton";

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
    <IconButton
      icon="terminal"
      label="New terminal"
      shortcut={shortcut}
      data-testid="new-terminal-button"
      title={safeCluster ? SAFE_REASON : undefined}
      aria-keyshortcuts={safeCluster ? undefined : shortcut}
      safe={safeCluster ? { reasonId: "new-terminal-safe-reason", nudge } : undefined}
      disabled={disabled}
      onClick={onClick}
    />
    {safeCluster && (
      <span id="new-terminal-safe-reason" className="sr-only">
        {SAFE_REASON}
      </span>
    )}
    {safeCluster && live}
    </>
  );
}
