/**
 * CS-26-6 - panel header buttons (ui-ux.md "Panels", design.md R-26-9).
 * Props frozen by the planner; contract pinned by `Dock.test.tsx`:
 * - root `<div data-testid="dock-header-<dock>">` holding EXACTLY two real
 *   buttons (no extra Tab stops);
 * - Pin toggle `data-testid="dock-pin-<dock>"`, `aria-pressed={pinned}`,
 *   `aria-label` = `Unpin <label>` when pinned, else `Pin <label>`;
 * - Hide button `data-testid="dock-hide-<dock>"`, `aria-label="Hide <label>"`;
 * - icons are SVG with `aria-hidden` (DECISIONS #36), no emoji/glyph text.
 *
 * Hide is SESSION state (App owns it, never persisted); the pin toggle writes
 * ONE settings key per click (App wires `config_set`).
 */
import Icon from "../icons/Icon";
import type { DockId } from "../../lib/shell/dock";

export type DockHeaderProps = {
  dock: DockId;
  /** Panel name used in aria-labels: "Resources" | "Terminal · Logs" | "Inspector". */
  label: string;
  pinned: boolean;
  onTogglePin: () => void;
  onHide: () => void;
  /** CS-46 (design §7): right zone only — the Pin duplicate is not rendered. Default false. */
  hidePin?: boolean;
};

/** Same icon-button shape as the TabStrip controls (tokens only, C1). */
const HEADER_BUTTON =
  "shrink-0 rounded px-1 py-1 text-xs text-faint outline-none hover:text-fg " +
  "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent";

/** The Hide chevron points at the edge the panel collapses toward. */
const HIDE_CHEVRON_CLASS: Readonly<Record<DockId, string>> = {
  left: "rotate-180",
  bottom: "rotate-90",
  right: "",
};

export default function DockHeader({ dock, label, pinned, onTogglePin, onHide, hidePin = false }: DockHeaderProps) {
  return (
    <div data-testid={`dock-header-${dock}`} className="flex shrink-0 items-center">
      {!hidePin && (
        <button
          type="button"
          data-testid={`dock-pin-${dock}`}
          aria-pressed={pinned}
          aria-label={pinned ? `Unpin ${label}` : `Pin ${label}`}
          title={pinned ? `Unpin ${label} (auto-hide)` : `Pin ${label}`}
          className={HEADER_BUTTON}
          onClick={onTogglePin}
        >
          <Icon name="context" />
        </button>
      )}
      <button
        type="button"
        data-testid={`dock-hide-${dock}`}
        aria-label={`Hide ${label}`}
        title={`Hide ${label}`}
        className={HEADER_BUTTON}
        onClick={onHide}
      >
        <Icon name="chevron-right" className={HIDE_CHEVRON_CLASS[dock]} />
      </button>
    </div>
  );
}
