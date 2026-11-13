/**
 * when-clause grammar (CS-16a, ui-shell §6.2).
 *
 *   or      := and ( "||" and )*
 *   and     := unary ( "&&" unary )*
 *   unary   := "!" unary | primary
 *   primary := "(" or ")" | key ( "==" literal )?
 *   key     := [A-Za-z][A-Za-z0-9.]*
 *   literal := "'" [^']* "'" | "true" | "false" | key-like bare word
 *
 * Precedence: `!` > `&&` > `||`; whitespace ignored. Pure — never `eval` /
 * `Function`. Bounded: source ≤ `MAX_WHEN_LEN` chars, nesting ≤
 * `MAX_WHEN_DEPTH` (`!` and parentheses both count).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */

export const MAX_WHEN_LEN = 256;
export const MAX_WHEN_DEPTH = 16;

export type WhenValue = boolean | string;
export type WhenContext = Readonly<Record<string, WhenValue>>;

export type WhenExpr =
  | { op: "true" }
  | { op: "key"; key: string }
  | { op: "eq"; key: string; value: WhenValue }
  | { op: "not"; expr: WhenExpr }
  | { op: "and"; left: WhenExpr; right: WhenExpr }
  | { op: "or"; left: WhenExpr; right: WhenExpr };

/**
 * Parse a when-clause. `""` / whitespace-only → `{ op: "true" }`. Syntax
 * error, over-long source or over-deep nesting → `null` (never throws).
 * Bare literal words: `true`/`false` → boolean, anything else → string.
 */
export function parseWhen(src: string): WhenExpr | null {
  void src;
  return null;
}

/**
 * Evaluate against `ctx` (own keys only — `Object.hasOwn`).
 * `key`: missing → false; boolean → itself; string → non-empty.
 * `eq`: missing → false; else strict `===` with the literal.
 */
export function evalWhen(expr: WhenExpr, ctx: WhenContext): boolean {
  void expr;
  void ctx;
  return false;
}

/** `parseWhen` + `evalWhen`; a clause that does not parse is `false`. */
export function whenMatches(src: string, ctx: WhenContext): boolean {
  void src;
  void ctx;
  return false;
}
