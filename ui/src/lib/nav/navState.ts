/**
 * CS-21-1 sidebar UI state + keyboard model (design.md section 21-1). Pure;
 * in-session only (persistence = CS-07, Zone A - see proposal Q-nav-persist).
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
  return { collapsed: false, expanded: ["workloads"] };
}

export function toggleGroup(state: NavState, groupId: string): NavState {
  const expanded = state.expanded.includes(groupId)
    ? state.expanded.filter((id) => id !== groupId)
    : [...state.expanded, groupId];
  return { ...state, expanded };
}

export function setCollapsed(state: NavState, collapsed: boolean): NavState {
  return { ...state, collapsed };
}

/** Expands the group(s) holding `itemId` (used when a tab becomes active). */
export function revealItem(state: NavState, tree: readonly NavGroup[], itemId: string): NavState {
  const path = groupPathOf(tree, itemId);
  if (path === null) return state;
  const missing = path.filter((id) => !state.expanded.includes(id));
  if (missing.length === 0) return state;
  return { ...state, expanded: [...state.expanded, ...missing] };
}

/** Ids of the groups containing `itemId`, outermost first (null = not found). */
function groupPathOf(tree: readonly NavGroup[], itemId: string): string[] | null {
  for (const group of tree) {
    if (group.items.some((item) => item.id === itemId)) return [group.id];
    const nested = groupPathOf(group.groups, itemId);
    if (nested !== null) return [group.id, ...nested];
  }
  return null;
}

export function flattenNav(tree: readonly NavGroup[], state: NavState): NavRow[] {
  const rows: NavRow[] = [];
  const walk = (groups: readonly NavGroup[], depth: number): void => {
    for (const group of groups) {
      const expanded = state.expanded.includes(group.id);
      rows.push({ kind: "group", id: group.id, label: group.label, depth, expanded });
      if (!expanded) continue;
      for (const item of group.items) {
        rows.push({ kind: "item", id: item.id, label: item.label, depth: depth + 1, groupId: group.id });
      }
      walk(group.groups, depth + 1);
    }
  };
  walk(tree, 0);
  return rows;
}

export function navKey(rows: readonly NavRow[], focusId: string | null, key: string): NavKeyResult | null {
  if (rows.length === 0) return null;
  const index = focusId === null ? -1 : rows.findIndex((r) => r.id === focusId);
  const row = index >= 0 ? rows[index] : undefined;
  switch (key) {
    case "ArrowDown": {
      const next = rows[index + 1];
      return next === undefined ? null : { type: "focus", id: next.id };
    }
    case "ArrowUp": {
      const prev = index > 0 ? rows[index - 1] : undefined;
      return prev === undefined ? null : { type: "focus", id: prev.id };
    }
    case "Home":
      return { type: "focus", id: rows[0].id };
    case "End":
      return { type: "focus", id: rows[rows.length - 1].id };
    case "ArrowRight": {
      if (row === undefined || row.kind !== "group") return null;
      if (!row.expanded) return { type: "toggle", id: row.id, expanded: true };
      const child = rows[index + 1];
      return child === undefined ? null : { type: "focus", id: child.id };
    }
    case "ArrowLeft": {
      if (row === undefined) return null;
      if (row.kind === "group" && row.expanded) return { type: "toggle", id: row.id, expanded: false };
      const parent = parentOf(rows, index, row);
      return parent === null ? null : { type: "focus", id: parent };
    }
    case "Enter":
    case " ": {
      if (row === undefined) return null;
      if (row.kind === "item") return { type: "activate", id: row.id };
      return { type: "toggle", id: row.id, expanded: !row.expanded };
    }
    default:
      return null;
  }
}

/** Parent group id of the row at `index`: an item's owning group, or the
 *  nearest preceding group row one level up (null at the top level). */
function parentOf(rows: readonly NavRow[], index: number, row: NavRow): string | null {
  if (row.kind === "item") return row.groupId;
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = rows[i];
    if (candidate.kind === "group" && candidate.depth < row.depth) return candidate.id;
  }
  return null;
}
