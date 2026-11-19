/**
 * CS-26-5 - titlebar "Terminal" button (R-26-8). FROZEN STUB (planner): the
 * signature is final, the body is a placeholder the 26-5 implementer replaces
 * (visible `Terminal` label, tooltip `New terminal (<chord>)`,
 * `aria-keyshortcuts`, `disabled`, click -> `onClick`).
 */
type NewTerminalButtonProps = {
  onClick: () => void;
  disabled: boolean;
  /** Display label of the bound shortcut (e.g. "Ctrl+`"). */
  shortcut: string;
};

export default function NewTerminalButton(props: NewTerminalButtonProps) {
  void props;
  return <button type="button" data-testid="new-terminal-button" />;
}
