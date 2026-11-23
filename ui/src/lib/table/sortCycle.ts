/**
 * CS-35 S2 (35-2): header sort for every kind (P3). Frozen interface: design.md section 2.
 * STUB; tests: sortCycle.test.ts. Does not replace `sortResourceRows` (view.ts; the
 * server-side `--sort-by` stays): this is the header-driven client sort.
 */
import type { TableRow } from "../api";

export type SortDir = "asc" | "desc";
export type SortType = "text" | "number" | "status" | "age";
export type SortCycleSetting = "threeState" | "twoState";
export type HeaderSort = { col: number; dir: SortDir; type: SortType };

/** Click cycle: threeState none, asc, desc, none; twoState asc and desc only. Another column starts at asc. */
export function nextSort(
  _current: HeaderSort | null,
  _col: number,
  _type: SortType,
  _cycle: SortCycleSetting,
): HeaderSort | null {
  throw new Error("cs-35: not implemented");
}

export function ariaSortOf(_current: HeaderSort | null, _col: number): "ascending" | "descending" | "none" {
  throw new Error("cs-35: not implemented");
}

/**
 * Stable client sort; `null` = default order (a copy, same order). text: case-folded compare;
 * number: leading numeric value, natural ("10" after "9"), non-numeric last; age: by
 * `createdAt` (older = larger age); status: severity rank of `toneOfStatus` (err first on
 * asc), then name. Tie-break: namespace then name. Never mutates the input.
 */
export function sortTableRows(_rows: readonly TableRow[], _sort: HeaderSort | null): TableRow[] {
  throw new Error("cs-35: not implemented");
}
