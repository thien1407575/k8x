/**
 * Internal route params for a filtered pods view (CS-06b-1, UXR-29 #7,
 * ui-shell §5.1 / §11 q12 → `?ns=&l=&fs=&sort=`) — pure codec, no router.
 *
 * Contract (design.md §Route codec — frozen):
 * - Params, in this order, each omitted when absent:
 *   `ns` (namespace, or `*` for `-A`), `l` (label selector), `fs` (field
 *   selector), `sort` (canonical sort path), `o` (`wide`), `q` (local terms
 *   as filter text: chip labels joined by one space, a label containing
 *   whitespace wrapped in `'…'`, or `"…"` when it contains `'`).
 * - Encoding = `URLSearchParams#toString()`; empty filter → `""`.
 * - `ast.ignored` is never encoded.
 * - Decoding treats the query as UNTRUSTED (deep link): optional leading `?`;
 *   length > {@link MAX_ROUTE_QUERY_LENGTH} → error; unknown params ignored;
 *   a known param given twice → error; `q` must parse to local terms only
 *   (no flags / scope / selectors / sort / output) → else error; the rebuilt
 *   filter text goes through `parseFilter` (all CS-06/06b caps and checks),
 *   whose error message is returned as is. Decoding never connects or
 *   navigates — it only yields filter text + AST.
 * - Round trip: for any AST from `parseFilter` outside paste mode,
 *   `routeToFilter(toRouteQuery(ast))` is ok and its `ast` deep-equals the
 *   input AST.
 */
import type { FilterAst } from "./parse";

export const MAX_ROUTE_QUERY_LENGTH = 8192;
export const ROUTE_PARAMS = ["ns", "l", "fs", "sort", "o", "q"] as const;

export type RouteDecode =
  | { ok: true; text: string; ast: FilterAst }
  | { ok: false; message: string };

export function toRouteQuery(ast: FilterAst): string {
  void ast;
  return ""; // CS-06b-1 STUB
}

export function routeToFilter(query: string): RouteDecode {
  void query;
  return { ok: false, message: "route decoding is not implemented yet (CS-06b-1 stub)" };
}
