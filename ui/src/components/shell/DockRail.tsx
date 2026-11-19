/**
 * CS-26-6 - collapsed-panel rail (ui-ux.md "Panels"). FROZEN STUB (planner):
 * props are final, the body is a placeholder.
 *
 * Contract the implementer fulfils (pinned by `Dock.test.tsx`):
 * - renders nothing when `mode === "docked"` or `items` is empty (a panel
 *   without tabs has no rail);
 * - root `<div role="group" aria-label="<label> rail" data-testid="dock-rail-<dock>">`;
 * - only in `mode === "hidden"` a first button `aria-label="Show <label>"`
 *   (`data-testid="dock-show-<dock>"`) calling `onShow`; never in `auto`;
 * - one `<button type="button" aria-label=<item.label>>` per item, in order,
 *   calling `onItem(item.id)`;
 * - mouse enter / leave on the root call `onHover(true)` / `onHover(false)`
 *   (the 150 / 400 ms timers live in App, not here).
 */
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

export default function DockRail(props: DockRailProps) {
  void props;
  return null;
}
