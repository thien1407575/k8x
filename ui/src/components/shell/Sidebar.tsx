/**
 * Left resource sidebar (CS-21-1; design.md section 21-1 "Sidebar DOM
 * contract"). STUB - renders nothing until implemented; props and test ids
 * are frozen by `Sidebar.test.tsx`.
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
 */
import type { NavGroup, NavItem } from "../../lib/nav/tree";
import type { NavState } from "../../lib/nav/navState";

export type SidebarProps = {
  tree: readonly NavGroup[];
  state: NavState;
  activeId: string | null;
  onState: (next: NavState) => void;
  onOpen: (item: NavItem) => void;
};

export default function Sidebar(_props: SidebarProps) {
  void [_props];
  return null;
}
