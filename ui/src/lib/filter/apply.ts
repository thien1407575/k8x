/**
 * Local (client-side) filtering of already-fetched rows (CS-06, UXR-4/29).
 *
 * Terms are AND-ed. A row matches a term when ANY visible column matches:
 * status, name, namespace, ready, restarts, node, ip, age (as displayed by
 * `formatAge`). Text = case-insensitive substring; regex = `compileSafeRegex`
 * (case-insensitive). `negate` inverts the term. Regexes are compiled once
 * per call, never per row. Server-side parts of the AST are ignored here.
 *
 * STUB (red commit) — implementer fills in.
 */
import type { PodRow } from "../api";
import type { FilterTerm } from "./parse";

export function applyLocalFilter(rows: PodRow[], terms: FilterTerm[]): PodRow[] {
  void terms;
  return rows;
}
