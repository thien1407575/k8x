/**
 * CS-21-1 sidebar UI state + keyboard model (design.md section 21-1). Pure;
 * STUB. In-session only (persistence = CS-07, Zone A - see proposal Q-nav-persist).
 *
 * `flattenNav(tree, state)` returns the visible rows in DOM order: a group row
 * (`depth` 0 for top groups, 1 for nested `crd:*` groups) followed, only when
 * expanded, by its items then its nested groups.
 * `navKey(rows, focusId, key)` = what a WAI-ARIA tree does for `key`:
 *   ArrowDown/ArrowUp/Home/End move focus (no wrap; `focusId === null` acts as
 *   "before first"); ArrowRight on a collapsed group expands it, on an
 *   expanded group moves to its first child; ArrowLeft on an expanded group
 *   collapses it, else moves to the parent group; Enter/Space on an item =
 *   `activate`, on a group = toggle; any other key returns `null`.
 */
import type { NavGroup } from "./tree";

export type NavState = {
  /** Whole sidebar collapsed to the icon rail. */
  collapsed: boolean;
  /** Ids of EXPANDED groups. */
  expanded: readonly string[];
};

export type NavRow =
  | { kind: "group"; id: string; label: string; depth: number; expanded: boolean }
  | { kind: "item"; id: string; label: string; depth: number; groupId: string };

export type NavKeyResult =
  | { type: "focus"; id: string }
  | { type: "toggle"; id: string; expanded: boolean }
  | { type: "activate"; id: string };

/** Sidebar open, only `workloads` expanded. */
export function initialNavState(): NavState {
  throw new Error("CS-21-1 stub: initialNavState not implemented");
}

export function toggleGroup(_state: NavState, _groupId: string): NavState {
  void [_state, _groupId];
  throw new Error("CS-21-1 stub: toggleGroup not implemented");
}

export function setCollapsed(_state: NavState, _collapsed: boolean): NavState {
  void [_state, _collapsed];
  throw new Error("CS-21-1 stub: setCollapsed not implemented");
}

/** Expands the group(s) holding `itemId` (used when a tab becomes active). */
export function revealItem(_state: NavState, _tree: readonly NavGroup[], _itemId: string): NavState {
  void [_state, _tree, _itemId];
  throw new Error("CS-21-1 stub: revealItem not implemented");
}

export function flattenNav(_tree: readonly NavGroup[], _state: NavState): NavRow[] {
  void [_tree, _state];
  throw new Error("CS-21-1 stub: flattenNav not implemented");
}

export function navKey(_rows: readonly NavRow[], _focusId: string | null, _key: string): NavKeyResult | null {
  void [_rows, _focusId, _key];
  throw new Error("CS-21-1 stub: navKey not implemented");
}
