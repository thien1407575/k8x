/**
 * Local (client-side) filtering of already-fetched rows (CS-06, UXR-4/29).
 *
 * Terms are AND-ed. A row matches a term when ANY visible column matches:
 * status, name, namespace, ready, restarts, node, ip, age (as displayed by
 * `formatAge`) and, since CS-40, the declared ports (`8080`, `8080/TCP`, port
 * name — `portsFilterStrings`). Text = case-insensitive substring; regex = `compileSafeRegex`
 * (case-insensitive). `negate` inverts the term. Regexes are compiled once
 * per call, never per row. Server-side parts of the AST are ignored here.
 *
 * CS-06b-1: `kind: "column"` terms filter ONE column with a typed comparison
 * (`matchColumn` in ./columns — null-cell and negation semantics live there);
 * they AND with text/regex terms exactly like every other local term.
 *
 * An unsafe/invalid regex can normally not reach this module (parse.ts
 * rejects it first); defence in depth (design.md §Filter grammar): it makes
 * the whole filter match nothing and never throws.
 */
import type { PodRow } from "../api";
import { formatAge } from "../../components/PodsTable";
import type { FilterTerm } from "./parse";
import { matchColumn } from "./columns";
import { compileSafeRegex } from "./regex";
import { portsFilterStrings } from "../table/podPorts";

/** The row's visible columns as displayed strings (nulls are not columns). */
function columnsOf(row: PodRow): string[] {
  const cols = [
    row.status,
    row.name,
    row.namespace,
    row.ready,
    String(row.restarts),
    formatAge(row.ageSecs),
  ];
  if (row.node != null) cols.push(row.node);
  if (row.ip != null) cols.push(row.ip);
  cols.push(...portsFilterStrings(row.ports));
  return cols;
}

export function applyLocalFilter(rows: PodRow[], terms: FilterTerm[]): PodRow[] {
  if (terms.length === 0) return rows;

  // Compile every term ONCE per call (never per row).
  const matchers: Array<(cols: string[], row: PodRow) => boolean> = [];
  for (const term of terms) {
    if (term.kind === "text") {
      const needle = term.value.toLowerCase();
      matchers.push((cols) => term.negate !== cols.some((c) => c.toLowerCase().includes(needle)));
    } else if (term.kind === "column") {
      // CS-06b-1: one column, typed comparison; `negate` is applied inside.
      matchers.push((_cols, row) => matchColumn(row, term));
    } else {
      const compiled = compileSafeRegex(term.source);
      if (!compiled.ok) return []; // unsafe regex → matches nothing, never throws
      matchers.push((cols) => term.negate !== cols.some((c) => compiled.re.test(c)));
    }
  }

  return rows.filter((row) => {
    const cols = columnsOf(row);
    return matchers.every((matches) => matches(cols, row));
  });
}
