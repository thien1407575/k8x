/**
 * CS-23-4 — titlebar "New window" button (DECISIONS #36: SVG icon, no emoji).
 * The shortcut is shown in the tooltip; the click handler is the caller's.
 */
import { IconButton } from "../icons/IconButton";

type NewWindowButtonProps = {
  onClick: () => void;
  /** Display label of the bound shortcut (e.g. "Ctrl+Shift+N"), or null. */
  shortcut: string | null;
};

export default function NewWindowButton({ onClick, shortcut }: NewWindowButtonProps) {
  return (
    <IconButton
      icon="new-window"
      label="New window"
      shortcut={shortcut ?? undefined}
      data-testid="new-window-button"
      onClick={onClick}
    />
  );
}
