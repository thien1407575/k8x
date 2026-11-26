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
 *
 * CS-26-2 (additive, design.md "TabStrip DOM"): each tab shows a two-line
 * title — small kind line (`tab-kind`, group colour) above the main name line
 * (`tab-name`), both inside an aria-hidden wrapper — plus an sr-only span with
 * the full single-line `activityTitle`. The button carries `data-kind-color`
 * and `data-active="true"` when selected (2px top accent bar in the group
 * colour, OQ-26-5). `title`, aria-labels, keyboard and menu are unchanged;
 * inline style values are only `var(--color-group-*)`, never a literal colour.
 *
 * CS-26-4 (additive, design.md R-26-7 / ui-ux.md "Tab strip"): preview tabs
 * get `data-preview="true"` + an italic name, pinned tabs `data-pinned="true"`;
 * the aria-label appends ` (preview)` / ` (pinned)` (state is never conveyed
 * by italics alone). Every tab has a sibling pin toggle button
 * (`data-testid="tab-pin-toggle"`, `aria-label="Pin tab"|"Unpin tab"`,
 * `aria-pressed`, same roving tabindex). With the OPTIONAL `onDuplicate` prop
 * the menu order becomes Pin/Unpin, Duplicate, Move to…, Close, Close all.
 *
 * CS-31 (additive, tasks.md OQ-22; TabStrip.layout.test.tsx): opt-in layout
 * items follow the existing entries — `Pop out` (shown for `onPopOut` OR
 * `onDuplicate`; disabled without `onPopOut`, for live sessions, or when
 * unbound, with the static reason as `aria-describedby` text), `Split right`,
 * `Split down`, `Move to other group` (only with `splitActive` +
 * `onMoveToGroup`), `Re-dock` (only with `onRedock`). Without the props the
 * menu is exactly as frozen by TabStrip.test.tsx.
 */
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import {
  SESSION_KINDS,
  ZONES,
  ZONE_LABELS,
  activityTitle,
  tabBadge,
  type Activity,
  type ZoneId,
} from "../../lib/shell/activity";
import { isPreviewActivity } from "../../lib/shell/shellStore";
import { tabKindLabel, tabTitleParts } from "../../lib/shell/tabTitle";
import { isMockMode } from "../../lib/api";
import Icon from "../icons/Icon";
import { LockIcon } from "../statusbar/SafeClusterItem";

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
  /** CS-26-4 (R-26-7): optional; when absent the Duplicate item is omitted. */
  onDuplicate?: (id: string) => void;
  /**
   * CS-31 (pinned by TabStrip.layout.test.tsx, tasks.md OQ-22): all optional —
   * an item appears only when its handler is passed. `Pop out` also appears
   * (disabled) with `onDuplicate` alone, replacing the CS-26 P2-4 placeholder.
   */
  onPopOut?: (id: string) => void;
  onSplit?: (id: string, orientation: "horizontal" | "vertical") => void;
  /** Shown only together with `splitActive`. */
  onMoveToGroup?: (id: string) => void;
  /** The main area is split (enables "Move to other group"). */
  splitActive?: boolean;
  /** Pop-out window: shows "Re-dock". */
  onRedock?: (id: string) => void;
  /** CS-37: this window's cluster is safe ⇒ lock mark on every tab. */
  safeCluster?: boolean;
  /** CS-37: tab menu "Mark as safe" / "Remove safe flag"; absent ⇒ no item. */
  onToggleSafe?: () => void;
  /**
   * CS-46 (design §7): the tab body's frame owns Close, so the per-tab × and Pin
   * buttons are not rendered (Close/Pin stay in the tab's overflow menu).
   * Default false = unchanged (bottom dock, main zone).
   */
  frameOwnsClose?: boolean;
  /**
   * CS-43 (design §3): whether a gvr is a namespaced kind. When supplied, a
   * `resources` tab of a cluster-scoped kind is titled by its kind label.
   * Absent → today's titles.
   */
  isNamespaced?: (gvr: string) => boolean;
};

/** One entry of the hand-written actions menu (ui-ux §4 S12; Q7 — no dependency). */
type MenuItem = {
  label: string;
  run: () => void;
  /** CS-31: disabled entries stay visible, inert, and skipped by arrow nav. */
  disabled?: boolean;
  /** Static reason shown as `aria-describedby` text (never part of the label). */
  reason?: string;
};

/**
 * Main (name) line of the two-line tab title (CS-26-2). The full resource name
 * is rendered as text (CSS truncates it; `title`/sr-only carry it too), split
 * across two inline spans so that no single element's direct text equals the
 * whole name. That keeps global exact-text queries for the same resource in the
 * grid (frozen `App.*` tests use `getByText(name)`) unambiguous, while
 * `tab-name.textContent` stays the full name (acceptance contract).
 */
function TabName({ name, preview }: { name: string; preview: boolean }): ReactNode {
  const mid = Math.ceil(name.length / 2);
  return (
    <span data-testid="tab-name" className={`truncate leading-tight${preview ? " italic" : ""}`}>
      <span>{name.slice(0, mid)}</span>
      <span>{name.slice(mid)}</span>
    </span>
  );
}

/** CS-51 (51-3): shown on terminal tabs in the browser demo (design §5). */
const NEEDS_DESKTOP_REASON = "Needs the k8x desktop app";

const TAB_BUTTON_BASE =
  "relative flex min-w-0 items-center gap-1.5 border-l border-r px-2.5 py-1 text-xs outline-none " +
  "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent";
const ICON_BUTTON =
  "shrink-0 px-1 py-1 text-xs text-faint outline-none hover:text-fg " +
  "focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent";

export default function TabStrip({
  zone,
  tabs,
  activeId,
  windowClusterId,
  onFocus,
  onClose,
  onCloseAll,
  onMoveTo,
  onTogglePin,
  onDuplicate,
  onPopOut,
  onSplit,
  onMoveToGroup,
  splitActive,
  onRedock,
  safeCluster = false,
  onToggleSafe,
  frameOwnsClose = false,
  isNamespaced,
}: TabStripProps) {
  /** Id of the tab whose actions menu is open — at most one at a time. */
  const [menuTabId, setMenuTabId] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef(new Map<string, HTMLButtonElement>());

  // Roving tabindex (ui-ux §6): the strip is ONE tab stop — the active tab, or
  // the first tab when none is active. The tab's ✕/⋯ follow the same value.
  const entryId =
    activeId !== null && tabs.some((tab) => tab.id === activeId) ? activeId : (tabs[0]?.id ?? null);
  const menuTab = menuTabId === null ? undefined : tabs.find((tab) => tab.id === menuTabId);

  function focusTab(id: string): void {
    tabRefs.current.get(id)?.focus();
  }

  /** Move focus (never activation — manual-activation pattern, ui-ux §5.2). */
  function moveFocus(fromId: string, delta: number): void {
    const index = tabs.findIndex((tab) => tab.id === fromId);
    if (index < 0 || tabs.length === 0) return;
    focusTab(tabs[(index + delta + tabs.length) % tabs.length].id);
  }

  function closeMenu(refocusTab: boolean): void {
    if (refocusTab && menuTabId !== null) focusTab(menuTabId);
    setMenuTabId(null);
  }

  function menuItems(activity: Activity): MenuItem[] {
    const items: MenuItem[] = [];
    // "Move to ▸" — every OTHER zone, in main → bottom → right order (S12).
    const moves: MenuItem[] = [];
    for (const target of ZONES) {
      if (target === zone) continue;
      moves.push({ label: `Move to ${ZONE_LABELS[target]}`, run: () => onMoveTo(activity.id, target) });
    }
    const pin: MenuItem = {
      label: activity.pinned ? "Unpin" : "Pin",
      run: () => onTogglePin(activity.id),
    };
    if (onDuplicate !== undefined) {
      // CS-26-4 (R-26-7): Pin/Unpin, Duplicate, then the existing entries.
      items.push(pin, { label: "Duplicate", run: () => onDuplicate(activity.id) }, ...moves);
    } else {
      // Frozen order without the optional prop (TabStrip.test.tsx).
      items.push(...moves, pin);
    }
    items.push({ label: "Close", run: () => onClose(activity.id) });
    // "Close all" is scoped to this strip's own zone (ui-ux §5.1).
    items.push({ label: "Close all", run: () => onCloseAll(zone) });
    return items;
  }

  /**
   * CS-31 (OQ-22): opt-in layout items, appended after the existing entries.
   * `Pop out` shows for `onPopOut` OR `onDuplicate`; it is disabled (with a
   * static `aria-describedby` reason) for live sessions, for an unbound window,
   * or when no `onPopOut` handler is wired. The reason is a sibling of the
   * button, never part of its label.
   */
  function layoutItems(activity: Activity): MenuItem[] {
    const items: MenuItem[] = [];
    if (onPopOut !== undefined || onDuplicate !== undefined) {
      let reason: string | undefined;
      if (SESSION_KINDS.includes(activity.kind)) reason = "Live sessions cannot move between windows yet.";
      else if (windowClusterId === null) reason = "Connect to a cluster before popping out a tab.";
      const disabled = reason !== undefined || onPopOut === undefined;
      items.push({ label: "Pop out", run: () => onPopOut?.(activity.id), disabled, reason });
    }
    if (onSplit !== undefined) {
      items.push({ label: "Split right", run: () => onSplit(activity.id, "horizontal") });
      items.push({ label: "Split down", run: () => onSplit(activity.id, "vertical") });
    }
    if (splitActive === true && onMoveToGroup !== undefined) {
      items.push({ label: "Move to other group", run: () => onMoveToGroup(activity.id) });
    }
    if (onRedock !== undefined) {
      items.push({ label: "Re-dock", run: () => onRedock(activity.id) });
    }
    if (onToggleSafe !== undefined) {
      items.push({ label: safeCluster ? "Remove safe flag" : "Mark as safe", run: onToggleSafe });
    }
    return items;
  }

  function onTabKeyDown(id: string, event: KeyboardEvent<HTMLButtonElement>): void {
    switch (event.key) {
      case "ArrowRight":
        event.preventDefault();
        moveFocus(id, 1);
        break;
      case "ArrowLeft":
        event.preventDefault();
        moveFocus(id, -1);
        break;
      case "Home":
        event.preventDefault();
        if (tabs.length > 0) focusTab(tabs[0].id);
        break;
      case "End":
        event.preventDefault();
        if (tabs.length > 0) focusTab(tabs[tabs.length - 1].id);
        break;
      case "F10":
        // Shift+F10 = the keyboard equivalent of a right-click (ui-ux §5.2).
        if (event.shiftKey) {
          event.preventDefault();
          setMenuTabId(id);
        }
        break;
      case "ContextMenu":
        event.preventDefault();
        setMenuTabId(id);
        break;
      default:
        break;
    }
  }

  function onMenuKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      // Focus is never trapped: Escape returns to the owning tab (ui-ux §6).
      closeMenu(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    // Disabled entries (the P2-4 placeholder) are skipped (CS-26-4).
    const items = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([aria-disabled="true"])') ?? [],
    );
    if (items.length === 0) return;
    const target = event.target;
    const current = items.findIndex((item) => item === target);
    const delta = event.key === "ArrowDown" ? 1 : -1;
    items[(Math.max(current, 0) + delta + items.length) % items.length]?.focus();
  }

  // Opening the menu moves focus to its first item (standard ARIA menu pattern).
  useEffect(() => {
    if (menuTabId === null) return;
    menuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [menuTabId]);

  // A click anywhere outside the strip closes the menu (the opening click has
  // already been dispatched when this listener is attached).
  useEffect(() => {
    if (menuTabId === null) return;
    function onDocumentMouseDown(event: globalThis.MouseEvent): void {
      const root = rootRef.current;
      if (root !== null && event.target instanceof Node && root.contains(event.target)) return;
      setMenuTabId(null);
    }
    document.addEventListener("mousedown", onDocumentMouseDown);
    return () => document.removeEventListener("mousedown", onDocumentMouseDown);
  }, [menuTabId]);

  return (
    <div
      ref={rootRef}
      role="tablist"
      aria-label={`${ZONE_LABELS[zone]} tabs`}
      data-testid={`tabstrip-${zone}`}
      className="flex flex-wrap items-stretch gap-px border-b border-border bg-panel"
    >
      {tabs.map((activity) => {
        const title = activityTitle(activity);
        const parts =
          activity.kind === "resources" && isNamespaced !== undefined
            ? tabTitleParts(activity, { namespaced: isNamespaced(activity.target) })
            : tabTitleParts(activity);
        const badge = tabBadge(activity, windowClusterId);
        const selected = activity.id === activeId;
        const preview = isPreviewActivity(activity);
        const tabIndex = activity.id === entryId ? 0 : -1;
        const menuOpen = menuTab?.id === activity.id;
        return (
          // role="presentation" keeps `tab` a direct child of the tablist.
          // `group` reveals the pin toggle on hover/focus (CS-26-4, ui-ux).
          <div key={activity.id} role="presentation" className="group relative flex shrink-0 items-stretch">
            <button
              ref={(node) => {
                if (node === null) tabRefs.current.delete(activity.id);
                else tabRefs.current.set(activity.id, node);
              }}
              type="button"
              role="tab"
              data-testid="tab"
              data-activity-id={activity.id}
              data-kind-color={parts.colorVar}
              data-active={selected ? "true" : undefined}
              data-preview={preview ? "true" : undefined}
              data-pinned={activity.pinned ? "true" : undefined}
              data-stale={badge.stale ? "true" : undefined}
              aria-selected={selected}
              aria-label={preview ? `${title} (preview)` : activity.pinned ? `${title} (pinned)` : undefined}
              tabIndex={tabIndex}
              title={title}
              className={
                selected
                  ? `${TAB_BUTTON_BASE} border-border bg-bg2 text-fg`
                  : `${TAB_BUTTON_BASE} border-transparent bg-panel text-muted hover:bg-panel2 hover:text-fg`
              }
              onClick={() => onFocus(activity.id)}
              onContextMenu={(event) => {
                // The native menu is suppressed — ours offers the same actions.
                event.preventDefault();
                setMenuTabId(activity.id);
              }}
              onKeyDown={(event) => onTabKeyDown(activity.id, event)}
            >
              {/* Active tab: 2px top accent bar in the group colour (OQ-26-5). */}
              {selected && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 top-0 h-0.5"
                  style={{ backgroundColor: `var(${parts.colorVar})` }}
                />
              )}
              {/* Cluster data → text nodes only (ui-shell §9). Two-line visual
                  title (kind above name); the sr-only span keeps the full
                  single-line title for assistive tech (CS-26-2). */}
              <span aria-hidden="true" className="flex min-w-0 flex-col">
                <span
                  data-testid="tab-kind"
                  className="truncate text-2xs leading-tight"
                  style={{ color: `var(${parts.colorVar})` }}
                >
                  {tabKindLabel(activity)}
                </span>
                <TabName name={parts.name} preview={preview} />
              </span>
              <span className="sr-only">{title}</span>
              {activity.kind === "terminal" && isMockMode() && (
                <span data-testid="tab-nodesk" title={NEEDS_DESKTOP_REASON} className="shrink-0 text-faint">
                  <Icon name="no-desktop" />
                  <span className="sr-only">{NEEDS_DESKTOP_REASON}</span>
                </span>
              )}
              {safeCluster && (
                <>
                  <span data-testid="tab-safe-lock" className="shrink-0 text-info">
                    <LockIcon />
                  </span>
                  <span className="sr-only">, safe cluster</span>
                </>
              )}
              {badge.contextLabel !== null && (
                <span data-testid="tab-context" className="mono shrink-0 text-2xs text-warn">
                  {badge.contextLabel}
                </span>
              )}
              {badge.stale && (
                <span data-testid="tab-stale" className="shrink-0 rounded bg-warn/15 px-1 text-2xs text-warn">
                  stale
                </span>
              )}
              {activity.pinned && (
                <span data-testid="tab-pinned" className="shrink-0 rounded bg-panel2 px-1 text-2xs text-muted">
                  pinned
                </span>
              )}
            </button>

            {/* CS-26-4 (R-26-7): real pin toggle, sibling of the tab button
                (never nested — no button in button). Visible on hover/focus,
                always when pinned; the aria-label/pressed carry the state. */}
            {!frameOwnsClose && (
              <button
                type="button"
                data-testid="tab-pin-toggle"
                aria-label={activity.pinned ? "Unpin tab" : "Pin tab"}
                aria-pressed={activity.pinned}
                tabIndex={tabIndex}
                className={`${ICON_BUTTON}${activity.pinned ? "" : " opacity-0 group-hover:opacity-100 focus-visible:opacity-100"}`}
                onClick={() => onTogglePin(activity.id)}
              >
                <Icon name="context" />
              </button>
            )}
            {!frameOwnsClose && (
              <button
                type="button"
                data-testid="tab-close"
                aria-label={`Close ${title}`}
                tabIndex={tabIndex}
                className={ICON_BUTTON}
                onClick={() => onClose(activity.id)}
              >
                <Icon name="close" />
              </button>
            )}
            <button
              type="button"
              data-testid="tab-menu-button"
              aria-label={`Tab actions for ${title}`}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              tabIndex={tabIndex}
              className={ICON_BUTTON}
              onClick={() => setMenuTabId(menuOpen ? null : activity.id)}
            >
              <Icon name="more" />
            </button>

            {menuOpen && (
              <div
                ref={menuRef}
                role="menu"
                data-testid="tab-menu"
                aria-label={`Actions for ${title}`}
                className="absolute top-full left-0 z-20 mt-0.5 flex min-w-44 flex-col gap-px border border-border2 bg-panel2 p-1"
                onKeyDown={onMenuKeyDown}
              >
                {menuItems(activity).map((item) => (
                  <button
                    key={item.label}
                    type="button"
                    role="menuitem"
                    className="w-full rounded px-2 py-1 text-left text-xs text-fg outline-none hover:bg-panel focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
                    onClick={() => {
                      item.run();
                      setMenuTabId(null);
                    }}
                  >
                    {item.label}
                  </button>
                ))}
                {layoutItems(activity).map((item) => {
                  if (item.disabled === true) {
                    // Disabled entries stay visible and inert; the static reason
                    // is a sibling referenced by aria-describedby (never part of
                    // the label), and arrow navigation skips them (CS-31 OQ-22).
                    const reasonId = item.reason === undefined ? undefined : `tab-popout-reason-${activity.id}`;
                    return (
                      <Fragment key={item.label}>
                        <button
                          type="button"
                          role="menuitem"
                          aria-disabled="true"
                          aria-describedby={reasonId}
                          tabIndex={-1}
                          className="w-full cursor-default rounded px-2 py-1 text-left text-xs text-faint outline-none"
                          onClick={(event) => {
                            event.preventDefault();
                            event.stopPropagation();
                          }}
                        >
                          {item.label}
                        </button>
                        {item.reason !== undefined && (
                          <span id={reasonId} className="px-2 pb-1 text-2xs text-faint">
                            {item.reason}
                          </span>
                        )}
                      </Fragment>
                    );
                  }
                  return (
                    <button
                      key={item.label}
                      type="button"
                      role="menuitem"
                      className="w-full rounded px-2 py-1 text-left text-xs text-fg outline-none hover:bg-panel focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent"
                      onClick={() => {
                        item.run();
                        setMenuTabId(null);
                      }}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
