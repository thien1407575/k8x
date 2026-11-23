/**
 * CS-35 S7/S8 (35-7b, 35-8): multi-row selection by stable key (P13). Frozen interface:
 * design.md section 1. Tests: multiSelect.test.ts. Pure and immutable.
 */
export type MultiSelection = ReadonlySet<string>;

export function toggleKey(sel: MultiSelection, key: string): MultiSelection {
  const next = new Set(sel);
  if (!next.delete(key)) next.add(key);
  return next;
}

/** Range select by position in `orderedKeys` (shift-click), inclusive, added to `sel`. Unknown anchor = just `to`. */
export function selectRange(
  sel: MultiSelection,
  orderedKeys: readonly string[],
  anchor: string | null,
  to: string,
): MultiSelection {
  const next = new Set(sel);
  const a = anchor === null ? -1 : orderedKeys.indexOf(anchor);
  const b = orderedKeys.indexOf(to);
  if (a < 0 || b < 0) {
    next.add(to);
    return next;
  }
  const lo = Math.min(a, b);
  const hi = Math.max(a, b);
  for (let i = lo; i <= hi; i += 1) next.add(orderedKeys[i]);
  return next;
}

/** Header checkbox: all visible keys selected = clear them; else select them all. Hidden keys untouched. */
export function toggleAllVisible(sel: MultiSelection, visibleKeys: readonly string[]): MultiSelection {
  const next = new Set(sel);
  const allSelected = visibleKeys.length > 0 && visibleKeys.every((k) => sel.has(k));
  for (const k of visibleKeys) {
    if (allSelected) next.delete(k);
    else next.add(k);
  }
  return next;
}

/** Filter change with setting `unselect`: drop keys not in `visibleKeys`; `keep`: unchanged. */
export function applyFilterToSelection(
  sel: MultiSelection,
  visibleKeys: readonly string[],
  mode: "unselect" | "keep",
): MultiSelection {
  if (mode === "keep") return sel;
  const visible = new Set(visibleKeys);
  return new Set([...sel].filter((k) => visible.has(k)));
}

/** Rows that disappeared from the data are dropped. */
export function pruneToExisting(sel: MultiSelection, existingKeys: readonly string[]): MultiSelection {
  const existing = new Set(existingKeys);
  return new Set([...sel].filter((k) => existing.has(k)));
}
