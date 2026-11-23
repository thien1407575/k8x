/**
 * CS-35 S7/S8 (35-7b, 35-8): multi-row selection by stable key (P13). Frozen interface:
 * design.md section 1. STUB; tests: multiSelect.test.ts. Pure and immutable.
 */
export type MultiSelection = ReadonlySet<string>;

export function toggleKey(_sel: MultiSelection, _key: string): MultiSelection {
  throw new Error("cs-35: not implemented");
}

/** Range select by position in `orderedKeys` (shift-click), inclusive, added to `sel`. Unknown anchor = just `to`. */
export function selectRange(
  _sel: MultiSelection,
  _orderedKeys: readonly string[],
  _anchor: string | null,
  _to: string,
): MultiSelection {
  throw new Error("cs-35: not implemented");
}

/** Header checkbox: all visible keys selected = clear them; else select them all. Hidden keys untouched. */
export function toggleAllVisible(_sel: MultiSelection, _visibleKeys: readonly string[]): MultiSelection {
  throw new Error("cs-35: not implemented");
}

/** Filter change with setting `unselect`: drop keys not in `visibleKeys`; `keep`: unchanged. */
export function applyFilterToSelection(
  _sel: MultiSelection,
  _visibleKeys: readonly string[],
  _mode: "unselect" | "keep",
): MultiSelection {
  throw new Error("cs-35: not implemented");
}

/** Rows that disappeared from the data are dropped. */
export function pruneToExisting(_sel: MultiSelection, _existingKeys: readonly string[]): MultiSelection {
  throw new Error("cs-35: not implemented");
}
