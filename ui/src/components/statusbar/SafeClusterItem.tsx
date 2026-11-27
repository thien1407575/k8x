/**
 * SafeClusterItem (CS-37 37-3a, ui-ux.md section 2(a)) — the status bar item
 * shown while the window's cluster is safe. A button that opens Settings ›
 * Clusters; state is icon + text, never colour alone (`--info`, a calm state).
 * Also exports `LockIcon` (inline SVG, no icon dependency, #36) for the tab
 * lock mark and the Settings rows.
 */
import type { ReactElement, Ref } from "react";
import { Icon } from "../icons/Icon";
import { safeStatusItem } from "../../lib/safeCluster/sourceText";
import type { SafeState } from "../../lib/safeCluster/types";

export function LockIcon({ className = "" }: { className?: string }): ReactElement {
  return <Icon name="lock" className={`shrink-0 ${className}`} />;
}

export type SafeClusterItemProps = {
  /** Effective state of the window's cluster; `null` = unknown (hidden). */
  state: SafeState | null;
  onClick: () => void;
  /** App keeps a ref so Esc in Settings can return focus here (ui-ux §2(a)). */
  buttonRef?: Ref<HTMLButtonElement>;
};

export default function SafeClusterItem({ state, onClick, buttonRef }: SafeClusterItemProps): ReactElement | null {
  const item = state === null ? null : safeStatusItem(state);
  if (item === null) return null;
  return (
    <button
      type="button"
      ref={buttonRef}
      data-testid="safe-cluster-item"
      aria-label={item.ariaLabel}
      title="Read-only guard for this cluster. Open settings to change."
      onClick={onClick}
      className="inline-flex items-center gap-1 rounded-full border border-info/55 bg-info/15 px-2 py-0.5 text-info outline-none hover:bg-panel2 focus-visible:ring-2 focus-visible:ring-accent"
    >
      <LockIcon />
      <span className="max-sm:hidden">{item.label}</span>
      <span className="hidden max-sm:inline">Safe</span>
      {item.autoTag && <span className="text-2xs uppercase">auto</span>}
    </button>
  );
}
