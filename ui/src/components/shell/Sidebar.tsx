/**
 * Left resource sidebar (CS-21-1; design.md section 21-1 "Sidebar DOM
 * contract"; ui-ux.md §2). Props and test ids are frozen by `Sidebar.test.tsx`.
 *
 * DOM contract:
 * - root `<nav aria-label="Resources" data-testid="nav-sidebar">`. When
 *   `state.collapsed` it renders only the rail (`data-testid="nav-rail"`) with
 *   ONE button `data-testid="nav-toggle"` (aria-label "Show sidebar",
 *   aria-expanded=false) and NO tree in the DOM.
 * - expanded: button `nav-toggle` (aria-label "Hide sidebar",
 *   aria-expanded=true) + `<ul role="tree" aria-label="Resource types">`.
 *   Group = `<li role="treeitem" aria-expanded data-testid="nav-group-<id>">`
 *   holding a `<ul role="group">` of its rows while expanded; item =
 *   `<li role="treeitem" data-testid="nav-item-<id>">`, label as plain text.
 *   The item whose id is `activeId` has `aria-current="page"`.
 * - roving tabindex: exactly ONE treeitem has tabIndex 0 (the focused row,
 *   default = first row), the rest -1. Keys via `navKey`. Click on an item:
 *   `onOpen(item)`; click on a group: toggles it (`onState`).
 * - icons are SVG (`Icon`), aria-hidden (DECISIONS #36).
 *
 * CS-26-2 (additive, design.md "Sidebar DOM"): every item row carries
 * `data-kind-color="<colorVar>"` and a decorative 6px dot
 * (`data-testid="nav-kind-dot"`, aria-hidden) painted from the group colour
 * token before the label (R-26-1/R-26-2). Inline style values are only
 * `var(--color-group-*)`, never a literal colour.
 *
 * CS-26-4 (additive, design.md R-26-7 / ui-ux.md "Sidebar"): click / Enter =
 * preview open (`onOpen(item)`); Ctrl/Cmd+click and middle-click (auxclick,
 * button 1) = `onOpen(item, { newTab: true })`. The item tooltip keeps the
 * label and mentions the new-tab gesture.
 *
 * CS-26-6 (additive, header slot only): optional `headerActions` ReactNode
 * rendered in the expanded header row next to `nav-toggle` (App passes the
 * left `DockHeader`). No change to the 26-2 DOM contracts; absent prop =
 * exactly the previous header.
 */
import { useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import type { NavGroup, NavItem } from "../../lib/nav/tree";
import { flattenNav, navKey, setCollapsed, toggleGroup, type NavRow, type NavState } from "../../lib/nav/navState";
import { kindMetaOfGvr } from "../../lib/nav/kindMeta";
import Icon from "../icons/Icon";

/** The gvr of the pods view (`pods` target), as used by `tabTitle.ts`. */
const PODS_GVR = "v1/pods";

export type SidebarProps = {
  tree: readonly NavGroup[];
  state: NavState;
  activeId: string | null;
  onState: (next: NavState) => void;
  /** CS-26-4 (R-26-7): `opts.newTab` on Ctrl/Cmd+click and middle-click. */
  onOpen: (item: NavItem, opts?: { newTab?: boolean }) => void;
  /** CS-26-6: panel-header controls (the left DockHeader); header slot only. */
  headerActions?: ReactNode;
  /**
   * CS-33 (33-3a): optional "Helm" entry rendered after the resource groups
   * (expanded sidebar only). `buildNavTree` stays frozen; absent prop =
   * exactly the previous DOM. Click / Enter call `helm.onOpen()`.
   */
  helm?: { active: boolean; onOpen: (opts?: { newTab?: boolean }) => void };
  /**
   * CS-H9 (D2): width in px of the EXPANDED sidebar (inline style; the
   * collapsed rail ignores it). Absent prop = exactly the previous DOM.
   */
  width?: number;
};

/** Roving-focus id of the CS-33 Helm row (not part of the nav tree). */
const HELM_ID = "nav-helm";

/** Find an item by id anywhere in the tree (items live in groups). */
function itemOf(tree: readonly NavGroup[], id: string): NavItem | null {
  for (const group of tree) {
    const hit = group.items.find((item) => item.id === id);
    if (hit !== undefined) return hit;
    const nested = itemOf(group.groups, id);
    if (nested !== null) return nested;
  }
  return null;
}

export default function Sidebar({ tree, state, activeId, onState, onOpen, headerActions, helm, width }: SidebarProps) {
  const rows = flattenNav(tree, state);
  /** Roving focus: the focused visible row, else the first row. */
  const [focusId, setFocusId] = useState<string | null>(null);
  const rowEls = useRef(new Map<string, HTMLLIElement>());
  const showHelm = helm !== undefined && !state.collapsed;
  const tabbableId =
    showHelm && focusId === HELM_ID
      ? HELM_ID
      : rows.some((r) => r.id === focusId)
        ? focusId
        : (rows[0]?.id ?? (showHelm ? HELM_ID : null));

  const register = (id: string) => (el: HTMLLIElement | null): void => {
    if (el === null) rowEls.current.delete(id);
    else rowEls.current.set(id, el);
  };

  const focusRow = (id: string): void => {
    setFocusId(id);
    rowEls.current.get(id)?.focus();
  };

  const onRowKeyDown = (e: KeyboardEvent<HTMLLIElement>, row: NavRow): void => {
    // CS-33: ArrowDown on the last visible row moves on to the Helm entry.
    if (showHelm && e.key === "ArrowDown" && rows[rows.length - 1]?.id === row.id) {
      e.preventDefault();
      e.stopPropagation();
      focusRow(HELM_ID);
      return;
    }
    const result = navKey(rows, row.id, e.key);
    if (result === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (result.type === "focus") {
      focusRow(result.id);
    } else if (result.type === "toggle") {
      setFocusId(result.id);
      onState(toggleGroup(state, result.id));
    } else {
      const item = itemOf(tree, result.id);
      if (item !== null) onOpen(item);
    }
  };

  const onGroupClick = (e: MouseEvent<HTMLLIElement>, groupId: string): void => {
    e.stopPropagation();
    setFocusId(groupId);
    onState(toggleGroup(state, groupId));
  };

  const onItemClick = (e: MouseEvent<HTMLLIElement>, item: NavItem): void => {
    e.stopPropagation();
    // Middle-click is handled by onAuxClick (some browsers also fire click
    // for button 1 — never open twice).
    if (e.button === 1) return;
    setFocusId(item.id);
    // CS-26-4 (R-26-7): Ctrl/Cmd+click always opens a NEW tab.
    if (e.ctrlKey || e.metaKey) onOpen(item, { newTab: true });
    else onOpen(item);
  };

  /** CS-26-4 (R-26-7): middle-click opens a new tab, exactly once. */
  const onItemAuxClick = (e: MouseEvent<HTMLLIElement>, item: NavItem): void => {
    if (e.button !== 1) return;
    e.stopPropagation();
    setFocusId(item.id);
    onOpen(item, { newTab: true });
  };

  const renderItem = (item: NavItem, row: NavRow): ReactNode => {
    const active = item.id === activeId;
    // CS-26-2: colour = the sidebar group of the kind (one lookup, R-26-1).
    const gvr = item.target.type === "pods" ? PODS_GVR : item.target.gvr;
    const colorVar = kindMetaOfGvr(gvr).colorVar;
    return (
      <li
        key={item.id}
        ref={register(item.id)}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-current={active ? "page" : undefined}
        data-testid={`nav-item-${item.id}`}
        data-kind-color={colorVar}
        tabIndex={tabbableId === item.id ? 0 : -1}
        title={`${item.label} — click opens a preview; Ctrl/Cmd+click or middle-click opens a new tab`}
        onClick={(e) => onItemClick(e, item)}
        onAuxClick={(e) => onItemAuxClick(e, item)}
        onKeyDown={(e) => onRowKeyDown(e, row)}
        className={`flex h-6.5 cursor-pointer items-center gap-1.5 rounded pr-1.5 text-sm outline-none ${
          row.depth > 1 ? "pl-8" : "pl-5"
        } ${
          active
            ? "border-l-2 border-fg bg-panel2 font-medium text-fg"
            : "border-l-2 border-transparent text-muted hover:bg-panel hover:text-fg"
        }`}
      >
        {/* Decorative group-colour dot; the label text carries the meaning. */}
        <span
          data-testid="nav-kind-dot"
          aria-hidden="true"
          className="size-1.5 shrink-0 rounded-sm"
          style={{ backgroundColor: `var(${colorVar})` }}
        />
        <span className="truncate">{item.label}</span>
      </li>
    );
  };

  const renderGroup = (group: NavGroup, row: NavRow): ReactNode => {
    const expanded = state.expanded.includes(group.id);
    return (
      <li
        key={group.id}
        ref={register(group.id)}
        role="treeitem"
        aria-level={row.depth + 1}
        aria-expanded={expanded}
        data-testid={`nav-group-${group.id}`}
        tabIndex={tabbableId === group.id ? 0 : -1}
        onClick={(e) => onGroupClick(e, group.id)}
        onKeyDown={(e) => onRowKeyDown(e, row)}
        className="outline-none"
      >
        <div
          title={group.label}
          className={`flex h-6.5 cursor-pointer items-center gap-1 rounded pr-1.5 text-sm font-semibold text-fg hover:bg-panel ${
            row.depth > 0 ? "pl-4" : "pl-1.5"
          }`}
        >
          <Icon
            name="chevron-right"
            className={`shrink-0 text-faint transition-transform duration-150 ${expanded ? "rotate-90" : ""}`}
          />
          <span className="truncate">{group.label}</span>
        </div>
        {expanded && (
          <ul role="group">
            {group.items.map((item) => {
              const itemRow = rows.find((r) => r.kind === "item" && r.id === item.id);
              return itemRow === undefined ? null : renderItem(item, itemRow);
            })}
            {group.groups.map((nested) => {
              const nestedRow = rows.find((r) => r.kind === "group" && r.id === nested.id);
              return nestedRow === undefined ? null : renderGroup(nested, nestedRow);
            })}
          </ul>
        )}
      </li>
    );
  };

  const toggleButton = (collapsed: boolean) => (
    <button
      type="button"
      data-testid="nav-toggle"
      aria-label={collapsed ? "Show sidebar" : "Hide sidebar"}
      aria-expanded={!collapsed}
      title={`${collapsed ? "Show" : "Hide"} sidebar (Ctrl+B)`}
      onClick={() => onState(setCollapsed(state, !collapsed))}
      className="rounded p-1 text-muted hover:bg-panel hover:text-fg"
    >
      <Icon name="chevron-right" className={collapsed ? "" : "rotate-180"} />
    </button>
  );

  if (state.collapsed) {
    return (
      <nav aria-label="Resources" data-testid="nav-sidebar" className="flex w-9 shrink-0 flex-col border-r border-border bg-bg2">
        <div data-testid="nav-rail" className="flex flex-col items-center py-1.5">
          {toggleButton(true)}
        </div>
      </nav>
    );
  }

  return (
    <nav
      aria-label="Resources"
      data-testid="nav-sidebar"
      className="flex w-58 shrink-0 flex-col border-r border-border bg-bg2"
      style={width === undefined ? undefined : { width: `${width}px` }}
    >
      <div className="flex items-center justify-between py-1.5 pl-3 pr-1.5">
        <span className="text-2xs uppercase tracking-wider text-faint">Resources</span>
        <div className="flex items-center">
          {headerActions}
          {toggleButton(false)}
        </div>
      </div>
      <ul role="tree" aria-label="Resource types" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-2">
        {tree.map((group) => {
          const row = rows.find((r) => r.kind === "group" && r.id === group.id);
          return row === undefined ? null : renderGroup(group, row);
        })}
        {helm !== undefined && (
          <li
            ref={register(HELM_ID)}
            role="treeitem"
            aria-level={1}
            aria-current={helm.active ? "page" : undefined}
            data-testid="nav-helm"
            tabIndex={tabbableId === HELM_ID ? 0 : -1}
            title="Helm releases"
            onClick={(e) => {
              e.stopPropagation();
              // Middle-click is handled by onAuxClick (never open twice).
              if (e.button === 1) return;
              setFocusId(HELM_ID);
              // CS-53: Ctrl/Cmd+click always opens a NEW Helm tab.
              if (e.ctrlKey || e.metaKey) helm.onOpen({ newTab: true });
              else helm.onOpen();
            }}
            onAuxClick={(e) => {
              if (e.button !== 1) return;
              e.stopPropagation();
              setFocusId(HELM_ID);
              helm.onOpen({ newTab: true });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                helm.onOpen();
              } else if (e.key === "ArrowUp") {
                e.preventDefault();
                e.stopPropagation();
                const last = rows[rows.length - 1];
                if (last !== undefined) focusRow(last.id);
              }
            }}
            className={`flex h-6.5 cursor-pointer items-center gap-1.5 rounded pl-1.5 pr-1.5 text-sm font-semibold outline-none ${
              helm.active
                ? "border-l-2 border-fg bg-panel2 text-fg"
                : "border-l-2 border-transparent text-fg hover:bg-panel"
            }`}
          >
            <Icon name="chevron-right" className="shrink-0 text-faint" />
            <span className="truncate">Helm releases</span>
          </li>
        )}
      </ul>
    </nav>
  );
}
