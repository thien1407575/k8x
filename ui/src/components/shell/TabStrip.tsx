/**
 * TabStrip (CS-18a) — one zone's tab strip (ui-shell §2.2/§3/§10).
 * DOM/a11y contract frozen in openspec/changes/cs-18a-shell-foundation/design.md
 * §TypeScript "TabStrip contract":
 *
 * - root `role="tablist"`, `aria-label="<zone label> tabs"`,
 *   `data-testid="tabstrip-<zone>"`;
 * - per tab: `<button role="tab" data-testid="tab" data-activity-id>` with
 *   `aria-selected`, roving `tabIndex` (active 0, others -1; first tab 0 when
 *   none active), text = title + context label (`data-testid="tab-context"`,
 *   only when pinned ctx ≠ window ctx) + `stale` marker
 *   (`data-testid="tab-stale"`, data kinds only) + `pinned` marker
 *   (`data-testid="tab-pinned"`);
 * - sibling buttons: close (`data-testid="tab-close"`, `aria-label="Close <title>"`)
 *   and actions (`data-testid="tab-menu-button"`,
 *   `aria-label="Tab actions for <title>"`, `aria-haspopup="menu"`);
 * - actions menu (`role="menu"`, `data-testid="tab-menu"`), items
 *   `role="menuitem"` in order: `Move to <zone label>` for each OTHER zone
 *   (main → bottom → right), `Pin`/`Unpin`, `Close`, `Close all`;
 *   opened by the actions button, right-click on the tab, `Shift+F10` or the
 *   `ContextMenu` key on a focused tab (focus moves to the first item);
 *   `Escape` closes it and returns focus to the tab; choosing an item closes it;
 * - `ArrowRight`/`ArrowLeft` (wrapping), `Home`/`End` move focus between tabs
 *   (manual activation — Enter/Space/click call `onFocus`).
 *
 * Titles/labels are cluster data → rendered as text only (ui-shell §9).
 */
import type { Activity, ZoneId } from "../../lib/shell/activity";

export type TabStripProps = {
  zone: ZoneId;
  tabs: Activity[];
  activeId: string | null;
  /** The window's current cluster (context name), `null` when none. */
  windowClusterId: string | null;
  onFocus: (id: string) => void;
  onClose: (id: string) => void;
  onCloseAll: (zone: ZoneId) => void;
  onMoveTo: (id: string, zone: ZoneId) => void;
  onTogglePin: (id: string) => void;
};

export default function TabStrip(props: TabStripProps) {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  return <div role="tablist" data-testid={`tabstrip-${props.zone}`} />;
}
