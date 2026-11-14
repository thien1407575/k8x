/**
 * PortForwardBadge (CS-11-2, Zone C) — the statusbar chip that opens the
 * forwards list (ui-ux.md §2.6/§3/§6; design-review R4). Pure UI: the count
 * comes from the App store, the click toggles the list.
 *
 * - HIDDEN at count 0 (R4 — keeps the App.icons statusbar assertions intact);
 * - visible text = `Forwards` + count (tabular digits); the `status-dot` uses
 *   the `ok` token — the word and count carry the meaning, never colour alone;
 * - `aria-label = activeForwardsLabel(n)`, `aria-expanded` = list open state;
 * - no dedicated forward icon exists and Icon.tsx is outside the 11-2 allowed
 *   files (Q-UX3) — the existing `status-dot` is reused.
 */
import type { ReactElement, Ref } from "react";
import { activeForwardsLabel } from "../../lib/portForward/portForward";
import Icon from "../icons/Icon";

export type PortForwardBadgeProps = {
  count: number;
  /** Whether the forwards list is open (aria-expanded). */
  expanded: boolean;
  onClick: () => void;
  /** App keeps a ref so Esc in the list can return focus here (ui-ux §5). */
  buttonRef?: Ref<HTMLButtonElement>;
};

export default function PortForwardBadge({
  count,
  expanded,
  onClick,
  buttonRef,
}: PortForwardBadgeProps): ReactElement | null {
  const label = activeForwardsLabel(count);
  if (label === null) return null;
  return (
    <button
      type="button"
      ref={buttonRef}
      data-testid="port-forward-badge"
      aria-label={label}
      aria-expanded={expanded}
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-full border border-border2 bg-panel2 px-2 py-0.5 text-muted hover:bg-panel hover:text-fg"
    >
      <Icon name="status-dot" className="shrink-0 text-ok" />
      <span>Forwards</span>
      <span className="tabular-nums">{count}</span>
    </button>
  );
}
