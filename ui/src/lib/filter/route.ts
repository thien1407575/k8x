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
 * - CS-06b-2a: a namespace subset encodes as `ns=a,b,c` (decoded through
 *   `-n a,b,c`).
 * - CS-06b-2b (openspec/changes/cs-06b-2b-columns-views/design.md §Route —
 *   frozen; tests `route.labels.test.ts`): params are now
 *   `ns, l, fs, sort, o, L, sl, q` (that order). `L` = `labelColumns`
 *   joined by `,` (decoded through `-L <value>`); `sl` = `1` for
 *   `showLabels` (decoded to `--show-labels`; any other `sl` value → error
 *   mentioning `sl`); a descending sort encodes as `sort=-<path>` (decoded
 *   through `--sort-by=-<path>`). The `q` guard additionally rejects a `q`
 *   that parses to `labelColumns` or `showLabels`. The round trip below now
 *   covers ASTs with label fields and descending sorts.
 * - `canonicalFilter(ast)` = `routeToFilter(toRouteQuery(ast))`: the
 *   canonical filter text + AST of `ast` (paste-mode `ignored` flags and the
 *   raw typed text are dropped — the CS-06b-1 invariant: anything stored or
 *   shared goes through `toRouteQuery`, never `appliedText`).
 * - Decoding treats the query as UNTRUSTED (deep link): optional leading `?`;
 *   length > {@link MAX_ROUTE_QUERY_LENGTH} → error; unknown params ignored;
 *   a known param given twice → error; `q` must parse to local terms only
 *   (no flags / scope / selectors / sort / output) → else error; the rebuilt
 *   filter text goes through `parseFilter` (all CS-06/06b caps and checks),
 *   whose error message is returned as is. Decoding never connects or
 *   navigates — it only yields filter text + AST.
 * - Round trip: for any AST from `parseFilter` outside paste mode,
 *   `routeToFilter(toRouteQuery(ast))` is ok and its `ast` deep-equals the
 *   input AST — EXCEPT (CS-06b-2c-1, D-S1) an AST whose values contain a
 *   control or bidi code unit (`parseFilter` still accepts them in local
 *   terms / selectors): its route fails with
 *   {@link ROUTE_CONTROL_CHARS_MESSAGE} (header sort is then a no-op and the
 *   tab's stored filter does not restore — design.md Deviation 5).
 */
import { EMPTY_FILTER, filterChips, hasServerPart, parseFilter, scopeNamespaces, type FilterAst } from "./parse";

export const MAX_ROUTE_QUERY_LENGTH = 8192;
export const ROUTE_PARAMS = ["ns", "l", "fs", "sort", "o", "L", "sl", "q"] as const;

/**
 * CS-06b-2c-1 (cs-06b-2b security review L2 — openspec/changes/
 * cs-06b-2c-columns-autocomplete/design.md §Route hardening — frozen; test
 * `route.control.test.ts`): after URL decoding, BEFORE the `q` guard and
 * before `parseFilter`, every known param value (`ROUTE_PARAMS`) containing
 * a C0 control (U+0000–U+001F), DEL / C1 (U+007F–U+009F) or a bidi
 * embedding/override/isolate (U+202A–U+202E, U+2066–U+2069) fails with
 * exactly this message (the value is never echoed).
 */
export const ROUTE_CONTROL_CHARS_MESSAGE = "route contains control or bidirectional characters";

/**
 * CS-06b-2c-1 (L3): the ONLY decode-failure text `view.showWorkloads`
 * reports (agents/palette) — codec messages can echo decoded values.
 */
export const INVALID_ROUTE_MESSAGE = "invalid route";

/**
 * CS-06b-2c-1 (L4): `view.showWorkloads` text when the decoded route could
 * not be kept on the tab (canonical route longer than the activity limit).
 */
export const ROUTE_NOT_STORED_MESSAGE = "route is too long to keep on the tab";

export type RouteDecode =
  | { ok: true; text: string; ast: FilterAst }
  | { ok: false; message: string };

const Q_LOCAL_ONLY_MESSAGE =
  "route parameter `q` must contain local filter terms only — no flags or selectors";

/**
 * CS-06b-2c-1 (D-S1, security review L2): true when a decoded value contains
 * a C0 control (U+0000–U+001F), DEL / C1 (U+007F–U+009F) or a bidi
 * embedding/override (U+202A–U+202E) / isolate (U+2066–U+2069) code unit.
 * Code-unit loop (no regex — `no-control-regex`), value never echoed.
 */
function hasControlOrBidi(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i);
    if (
      (c >= 0x00 && c <= 0x1f) ||
      (c >= 0x7f && c <= 0x9f) ||
      (c >= 0x202a && c <= 0x202e) ||
      (c >= 0x2066 && c <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Wrap a value in `'…'` when it contains whitespace (or `"…"` when it already
 * contains `'`); a value with BOTH quote kinds cannot be re-quoted safely →
 * `null` (design.md §Route codec). Values without whitespace stay bare.
 */
function quoteRouteValue(value: string): string | null {
  if (value.includes("'") && value.includes('"')) return null;
  // A lone quote left bare would pair with a quote in a later param (e.g. q)
  // and merge them into one token — quote any value containing a quote too
  // (security review L2).
  if (!/[\s'"]/.test(value)) return value;
  return value.includes("'") ? `"${value}"` : `'${value}'`;
}

function bothQuoteKindsError(): RouteDecode {
  return {
    ok: false,
    message: `route value cannot be quoted — it contains both ' and "`,
  };
}

export function toRouteQuery(ast: FilterAst): string {
  const params = new URLSearchParams();
  if (ast.scope) {
    params.set("ns", ast.scope.kind === "all" ? "*" : scopeNamespaces(ast.scope));
  }
  if (ast.labelSelector !== null) params.set("l", ast.labelSelector);
  if (ast.fieldSelector !== null) params.set("fs", ast.fieldSelector);
  if (ast.sort) params.set("sort", `${ast.sort.desc === true ? "-" : ""}${ast.sort.path}`);
  if (ast.output === "wide") params.set("o", "wide");
  // CS-06b-2b: label display params after `o`, before `q` (ROUTE_PARAMS order).
  if (ast.labelColumns !== undefined && ast.labelColumns.length > 0) {
    params.set("L", ast.labelColumns.join(","));
  }
  if (ast.showLabels === true) params.set("sl", "1");
  if (ast.terms.length > 0) {
    // Chip labels of the local terms, in input order (same labels the bar shows).
    const labels = filterChips(ast)
      .filter((chip) => chip.key.startsWith("term-"))
      .map((chip) => chip.label);
    // A label with both quote kinds cannot be wrapped; emit it bare (pathological
    // input — decode re-parses `q` with the full tokenizer either way).
    params.set("q", labels.map((label) => quoteRouteValue(label) ?? label).join(" "));
  }
  // `ast.ignored` is never encoded (flag values must not reach a shareable URL).
  return params.toString();
}

export function routeToFilter(query: string): RouteDecode {
  if (query.length > MAX_ROUTE_QUERY_LENGTH) {
    return {
      ok: false,
      message: `route query is too long (max ${MAX_ROUTE_QUERY_LENGTH} characters)`,
    };
  }
  const raw = query.startsWith("?") ? query.slice(1) : query;
  if (raw === "") return { ok: true, text: "", ast: EMPTY_FILTER };

  const params = new URLSearchParams(raw);
  const values = new Map<string, string>();
  for (const key of ROUTE_PARAMS) {
    const all = params.getAll(key);
    if (all.length > 1) {
      return { ok: false, message: "duplicate route parameter `" + key + "`" };
    }
    if (all.length === 1) values.set(key, all[0]);
  }
  // Unknown params are ignored (never read).

  // CS-06b-2c-1 (D-S1, security review L2): decoded values of KNOWN params
  // must not carry control / bidi code units — checked before the `q` guard
  // and before `parseFilter`, with a fixed message (value never echoed).
  for (const value of values.values()) {
    if (hasControlOrBidi(value)) {
      return { ok: false, message: ROUTE_CONTROL_CHARS_MESSAGE };
    }
  }

  // `q` is untrusted filter text: it must parse ALONE to local terms only —
  // no scope, selectors, sort, output or paste-mode flags may hide in it.
  const q = values.get("q");
  if (q !== undefined) {
    const parsed = parseFilter(q);
    if (
      !parsed.ok ||
      hasServerPart(parsed.ast) ||
      parsed.ast.sort !== undefined ||
      parsed.ast.output !== undefined ||
      parsed.ast.labelColumns !== undefined ||
      parsed.ast.showLabels !== undefined ||
      (parsed.ast.ignored !== undefined && parsed.ast.ignored.length > 0)
    ) {
      return { ok: false, message: Q_LOCAL_ONLY_MESSAGE };
    }
  }

  // Rebuild filter text in grammar order; every value is re-quoted, then the
  // whole text goes through parseFilter (all CS-06/06b caps and checks apply).
  const parts: string[] = [];
  const ns = values.get("ns");
  if (ns !== undefined) {
    if (ns === "*") {
      parts.push("-A");
    } else {
      const quoted = quoteRouteValue(ns);
      if (quoted === null) return bothQuoteKindsError();
      parts.push("-n", quoted);
    }
  }
  for (const [key, flag] of [
    ["l", "-l"],
    ["fs", "--field-selector"],
  ] as const) {
    const value = values.get(key);
    if (value !== undefined) {
      const quoted = quoteRouteValue(value);
      if (quoted === null) return bothQuoteKindsError();
      parts.push(flag, quoted);
    }
  }
  const sort = values.get("sort");
  if (sort !== undefined) {
    const quoted = quoteRouteValue(sort);
    if (quoted === null) return bothQuoteKindsError();
    parts.push(`--sort-by=${quoted}`);
  }
  const output = values.get("o");
  if (output !== undefined) {
    const quoted = quoteRouteValue(output);
    if (quoted === null) return bothQuoteKindsError();
    parts.push("-o", quoted);
  }
  // CS-06b-2b: `-L <quoted L>` then `--show-labels`, then `q` (design §route.ts).
  const labelColumns = values.get("L");
  if (labelColumns !== undefined) {
    const quoted = quoteRouteValue(labelColumns);
    if (quoted === null) return bothQuoteKindsError();
    parts.push("-L", quoted);
  }
  const showLabels = values.get("sl");
  if (showLabels !== undefined) {
    if (showLabels !== "1") {
      return { ok: false, message: "route parameter `sl` must be exactly `1` (--show-labels)" };
    }
    parts.push("--show-labels");
  }
  if (q !== undefined) parts.push(q);

  const text = parts.join(" ");
  const parsed = parseFilter(text);
  if (!parsed.ok) return { ok: false, message: parsed.error.message };
  return { ok: true, text, ast: parsed.ast };
}

/**
 * CS-06b-2b: canonical filter text + AST of `ast` — exactly
 * `routeToFilter(toRouteQuery(ast))` (header sort and per-tab history store
 * and re-apply THIS text, never the raw `appliedText`).
 */
export function canonicalFilter(ast: FilterAst): RouteDecode {
  return routeToFilter(toRouteQuery(ast));
}
