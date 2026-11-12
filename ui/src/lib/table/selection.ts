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
  const n = keys.length;
  if (n === 0) return null;
  const i = current === null ? -1 : keys.indexOf(current);
  // No current row (or it vanished): End starts at the last, everything else
  // at the first.
  if (i < 0) return move === "end" ? keys[n - 1] : keys[0];
  const p = Math.max(1, pageSize);
  let next = i;
  switch (move) {
    case "up":
      next = Math.max(0, i - 1);
      break;
    case "down":
      next = Math.min(n - 1, i + 1);
      break;
    case "pageUp":
      next = Math.max(0, i - p);
      break;
    case "pageDown":
      next = Math.min(n - 1, i + p);
      break;
    case "home":
      next = 0;
      break;
    case "end":
      next = n - 1;
      break;
  }
  return keys[next];
}

export function reconcileSelection(
  keys: readonly string[],
  previousKey: string | null,
  previousIndex: number,
): string | null {
  if (previousKey === null) return null;
  // Follow the row by key when it survived (it may have moved under sorting).
  if (keys.includes(previousKey)) return previousKey;
  const n = keys.length;
  if (n === 0) return null;
  // Row deleted/filtered out: keep the cursor index, clamped (k9s behaviour).
  const idx = Math.min(Math.max(previousIndex, 0), n - 1);
  return keys[idx];
}
