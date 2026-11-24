/**
 * CS-35 (35-3) — apply per-kind column prefs (ui-ux §3/§5) to the column
 * indices the table would show anyway. Pure.
 * - Empty prefs ⇒ the defaults, untouched (existing behaviour).
 * - `visible` (names) replaces the default set; unknown names are ignored.
 * - The `Name` column can never be hidden and is always first.
 * - `order` lists names to put first (after Name); the rest keep table order.
 */
import type { ColumnPrefs } from "../layout/columnPrefs";

export const NAME_COLUMN = "Name";

export function applyColumnPrefs(
  names: readonly string[],
  defaults: readonly number[],
  prefs: ColumnPrefs,
): number[] {
  if (prefs.visible === null && prefs.order.length === 0) return [...defaults];
  const shown = new Set(prefs.visible);
  let idx: number[] =
    prefs.visible === null ? [...defaults] : names.flatMap((n, i) => (shown.has(n) ? [i] : []));
  const nameIdx = names.indexOf(NAME_COLUMN);
  if (nameIdx >= 0 && !idx.includes(nameIdx)) idx = [nameIdx, ...idx];
  const rank = (i: number): number => {
    if (i === nameIdx) return -1;
    const r = prefs.order.indexOf(names[i]);
    return r >= 0 ? r : prefs.order.length;
  };
  // Array#sort is stable: ties (unranked) keep table order.
  return [...idx].sort((a, b) => a - b).sort((a, b) => rank(a) - rank(b));
}
