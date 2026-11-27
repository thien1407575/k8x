/**
 * CS-35 S2 (35-2): header sort for every kind (P3). Frozen interface: design.md section 2.
 * Tests: sortCycle.test.ts. Does not replace `sortResourceRows` (view.ts; the
 * server-side `--sort-by` stays): this is the header-driven client sort.
 * `col` is an index into `TableRow.cells`; `-1` means the Namespace column.
 */
import type { TableRow } from "../api";
import { TONE_RANK, toneOfStatus } from "./statusTone";

export type SortDir = "asc" | "desc";
export type SortType = "text" | "number" | "status" | "age";
export type SortCycleSetting = "threeState" | "twoState";
export type HeaderSort = { col: number; dir: SortDir; type: SortType };

/** Click cycle: threeState none, asc, desc, none; twoState asc and desc only. Another column starts at asc. */
export function nextSort(
  current: HeaderSort | null,
  col: number,
  type: SortType,
  cycle: SortCycleSetting,
): HeaderSort | null {
  if (current === null || current.col !== col) return { col, dir: "asc", type };
  if (current.dir === "asc") return { col, dir: "desc", type };
  return cycle === "twoState" ? { col, dir: "asc", type } : null;
}

export function ariaSortOf(current: HeaderSort | null, col: number): "ascending" | "descending" | "none" {
  if (current === null || current.col !== col) return "none";
  return current.dir === "asc" ? "ascending" : "descending";
}

function cellOf(row: TableRow, col: number): string {
  if (col < 0) return row.namespace ?? "";
  return row.cells[col] ?? "";
}

function cmpText(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

function leadingNumber(text: string): number | null {
  const m = /^\s*(-?\d+(?:\.\d+)?)/.exec(text);
  return m === null ? null : Number(m[1]);
}

/** Tie-break: namespace then name, always ascending. */
function tieBreak(a: TableRow, b: TableRow): number {
  return cmpText(a.namespace ?? "", b.namespace ?? "") || cmpText(a.name, b.name);
}

/** Compare nullable numbers with `null` last in BOTH directions. */
function cmpNullable(a: number | null, b: number | null, dir: SortDir): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return dir === "asc" ? a - b : b - a;
}

/**
 * Stable client sort; `null` = default order (a copy, same order). text: case-folded compare;
 * number: leading numeric value, natural ("10" after "9"), non-numeric last; age: by
 * `createdAt` (older = larger age); status: severity rank of `toneOfStatus` (err first on
 * asc), then name. Tie-break: namespace then name. Never mutates the input.
 */
export function sortTableRows(rows: readonly TableRow[], sort: HeaderSort | null): TableRow[] {
  const out = [...rows];
  if (sort === null) return out;
  const sign = sort.dir === "asc" ? 1 : -1;
  const compare = (a: TableRow, b: TableRow): number => {
    let c: number;
    switch (sort.type) {
      case "number":
        c = cmpNullable(leadingNumber(cellOf(a, sort.col)), leadingNumber(cellOf(b, sort.col)), sort.dir);
        break;
      case "age": {
        // Age grows as createdAt shrinks: asc age = newest first.
        const ta = a.createdAt === null ? Number.NaN : Date.parse(a.createdAt);
        const tb = b.createdAt === null ? Number.NaN : Date.parse(b.createdAt);
        c = cmpNullable(Number.isNaN(ta) ? null : -ta, Number.isNaN(tb) ? null : -tb, sort.dir);
        break;
      }
      case "status":
        c = sign * (TONE_RANK[toneOfStatus(cellOf(a, sort.col))] - TONE_RANK[toneOfStatus(cellOf(b, sort.col))]);
        break;
      default:
        c = sign * cmpText(cellOf(a, sort.col), cellOf(b, sort.col));
    }
    return c !== 0 ? c : tieBreak(a, b);
  };
  // Array#sort is stable.
  return out.sort(compare);
}
