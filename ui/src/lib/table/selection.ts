/**
 * Row selection for tables (CS-08a — UXR-5; frozen in
 * openspec/changes/cs-08a-row-keys-describe/design.md §TypeScript).
 * Pure module: no React, no IPC.
 *
 * Selection is keyed by a stable row key (`namespace/name` for pods), never
 * by index — live upserts/deletes and sorting (CS-06b) reorder rows.
 *
 * `moveSelection(keys, current, move, pageSize)`:
 * - `keys` empty → `null`;
 * - `current` null or not in `keys` → `"end"` selects the LAST key, every
 *   other move selects the FIRST key;
 * - otherwise from index `i` (n = keys.length, p = max(1, pageSize)):
 *   up → max(0, i-1); down → min(n-1, i+1); pageUp → max(0, i-p);
 *   pageDown → min(n-1, i+p); home → 0; end → n-1 (no wrap-around).
 *
 * `reconcileSelection(keys, previousKey, previousIndex)` — after the rows
 * changed:
 * - `previousKey` null → `null`;
 * - `previousKey` still in `keys` → `previousKey` (row may have moved);
 * - `keys` empty → `null`;
 * - else (row deleted / filtered out) → the key now at
 *   `clamp(previousIndex, 0, n-1)` — the cursor stays where it was (k9s).
 */
import type { RowMove } from "./rowKeys";

/** Stable key of a pod row: `<namespace>/<name>`. */
export function rowKey(row: { namespace: string; name: string }): string {
  return `${row.namespace}/${row.name}`;
}

export function moveSelection(
  keys: readonly string[],
  current: string | null,
  move: RowMove,
  pageSize: number,
): string | null {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void keys;
  void current;
  void move;
  void pageSize;
  return null;
}

export function reconcileSelection(
  keys: readonly string[],
  previousKey: string | null,
  previousIndex: number,
): string | null {
  // STUB (CS-08a [red]) — implementer: see module docs.
  void keys;
  void previousKey;
  void previousIndex;
  return null;
}
