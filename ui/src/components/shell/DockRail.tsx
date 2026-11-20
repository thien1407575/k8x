/**
 * CS-26-6 - collapsed-panel rail (ui-ux.md "Panels", feature.md F4).
 * Props frozen by the planner; contract pinned by `Dock.test.tsx`:
 * - renders nothing when `mode === "docked"` or `items` is empty (a panel
 *   without tabs has no rail);
 * - root `<div role="group" aria-label="<label> rail" data-testid="dock-rail-<dock>">`;
 * - only in `mode === "hidden"` a first button `aria-label="Show <label>"`
 *   (`data-testid="dock-show-<dock>"`) calling `onShow`; never in `auto`;
 * - one `<button type="button" aria-label=<item.label>>` per item, in order,
 *   calling `onItem(item.id)`;
 * - mouse enter / leave on the root call `onHover(true)` / `onHover(false)`
 *   (the 150 / 400 ms timers live in App, not here).
 *
 * The enter/leave listeners are NATIVE (ref + addEventListener): React's
 * synthetic onMouseEnter/Leave are derived from mouseover/mouseout, so a
 * plain `mouseenter` dispatched on the root (tests, assistive tech) must
 * still reach `onHover`. Left items carry the group-colour dot (R-26-1);
 * bottom items show tab labels; right items read vertically.
 */
import { useEffect, useRef } from "react";
import Icon from "../icons/Icon";
import type { DockId, DockMode } from "../../lib/shell/dock";

export type DockRailItem = { id: string; label: string };

export type DockRailProps = {
  dock: DockId;
  label: string;
  mode: DockMode;
  items: readonly DockRailItem[];
  onShow: () => void;
  onItem: (id: string) => void;
  onHover: (entered: boolean) => void;
};

const RAIL_CLASS: Readonly<Record<DockId, string>> = {
  left: "flex w-9 shrink-0 flex-col items-center gap-1 border-r border-border bg-bg2 py-1.5",
  bottom:
    "flex h-9 min-w-0 shrink-0 flex-row items-center gap-1 overflow-x-auto border-t border-border bg-bg2 px-1.5",
  right:
    "flex w-9 shrink-0 flex-col items-center gap-1 overflow-y-auto border-l border-border bg-bg2 py-1.5",
};

const RAIL_BUTTON =
  "shrink-0 rounded px-1 py-1 text-xs text-muted outline-none hover:text-fg " +
  "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent";

/** The Show chevron points away from the edge (the panel expands back). */
const SHOW_CHEVRON_CLASS: Readonly<Record<DockId, string>> = {
  left: "",
  bottom: "-rotate-90",
  right: "rotate-180",
};

export default function DockRail({ dock, label, mode, items, onShow, onItem, onHover }: DockRailProps) {
  const shown = mode !== "docked" && items.length > 0;
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = rootRef.current;
    if (!shown || el === null) return;
    const enter = (): void => onHover(true);
    const leave = (): void => onHover(false);
    el.addEventListener("mouseenter", enter);
    el.addEventListener("mouseleave", leave);
    return () => {
      el.removeEventListener("mouseenter", enter);
      el.removeEventListener("mouseleave", leave);
    };
  }, [shown, onHover]);

  if (!shown) return null;

  return (
    <div
      ref={rootRef}
      role="group"
      aria-label={`${label} rail`}
      data-testid={`dock-rail-${dock}`}
      className={RAIL_CLASS[dock]}
    >
      {mode === "hidden" && (
        <button
          type="button"
          data-testid={`dock-show-${dock}`}
          aria-label={`Show ${label}`}
          title={`Show ${label}`}
          className={RAIL_BUTTON}
          onClick={onShow}
        >
          <Icon name="chevron-right" className={SHOW_CHEVRON_CLASS[dock]} />
        </button>
      )}
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-label={item.label}
          title={item.label}
          className={`${RAIL_BUTTON}${dock === "bottom" ? " max-w-40 truncate" : ""}`}
          onClick={() => onItem(item.id)}
        >
          {dock === "left" ? (
            <span
              aria-hidden="true"
              className="block size-1.5 rounded-full"
              style={{ backgroundColor: `var(--color-group-${item.id})` }}
            />
          ) : (
            <span className={dock === "right" ? "block [writing-mode:vertical-rl]" : undefined}>{item.label}</span>
          )}
        </button>
      ))}
    </div>
  );
}
