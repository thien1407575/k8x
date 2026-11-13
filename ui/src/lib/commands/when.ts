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
  if (src.length > MAX_WHEN_LEN) return null;
  if (src.trim() === "") return { op: "true" };

  let pos = 0;
  let depth = 0;
  let failed = false;

  const isWs = (ch: string): boolean => ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\f" || ch === "\v";
  const skipWs = (): void => {
    while (pos < src.length && isWs(src[pos])) pos += 1;
  };
  const fail = (): null => {
    failed = true;
    return null;
  };
  const readKey = (): string => {
    const start = pos;
    if (pos < src.length && /[A-Za-z]/.test(src[pos])) {
      pos += 1;
      while (pos < src.length && /[A-Za-z0-9.]/.test(src[pos])) pos += 1;
    }
    return src.slice(start, pos);
  };
  const readLiteral = (): WhenValue | undefined => {
    if (pos < src.length && src[pos] === "'") {
      const end = src.indexOf("'", pos + 1);
      if (end === -1) return undefined;
      const value = src.slice(pos + 1, end);
      pos = end + 1;
      return value;
    }
    const word = readKey();
    if (word === "") return undefined;
    if (word === "true") return true;
    if (word === "false") return false;
    return word;
  };

  const parseOr = (): WhenExpr | null => {
    let left = parseAnd();
    if (left === null) return null;
    skipWs();
    while (!failed && src.startsWith("||", pos)) {
      pos += 2;
      const right = parseAnd();
      if (right === null) return null;
      left = { op: "or", left, right };
      skipWs();
    }
    return left;
  };
  const parseAnd = (): WhenExpr | null => {
    let left = parseUnary();
    if (left === null) return null;
    skipWs();
    while (!failed && src.startsWith("&&", pos)) {
      pos += 2;
      const right = parseUnary();
      if (right === null) return null;
      left = { op: "and", left, right };
      skipWs();
    }
    return left;
  };
  const parseUnary = (): WhenExpr | null => {
    skipWs();
    if (pos < src.length && src[pos] === "!") {
      depth += 1;
      if (depth > MAX_WHEN_DEPTH) return fail();
      pos += 1;
      const expr = parseUnary();
      depth -= 1;
      if (expr === null) return null;
      return { op: "not", expr };
    }
    return parsePrimary();
  };
  const parsePrimary = (): WhenExpr | null => {
    skipWs();
    if (pos < src.length && src[pos] === "(") {
      depth += 1;
      if (depth > MAX_WHEN_DEPTH) return fail();
      pos += 1;
      const expr = parseOr();
      if (expr === null) return null;
      skipWs();
      if (pos >= src.length || src[pos] !== ")") return fail();
      pos += 1;
      depth -= 1;
      return expr;
    }
    const key = readKey();
    if (key === "") return fail();
    skipWs();
    if (src.startsWith("==", pos)) {
      pos += 2;
      skipWs();
      const value = readLiteral();
      if (value === undefined) return fail();
      return { op: "eq", key, value };
    }
    return { op: "key", key };
  };

  const expr = parseOr();
  if (expr === null || failed) return null;
  skipWs();
  if (pos !== src.length) return null;
  return expr;
}

/**
 * Evaluate against `ctx` (own keys only — `Object.hasOwn`).
 * `key`: missing → false; boolean → itself; string → non-empty.
 * `eq`: missing → false; else strict `===` with the literal.
 */
export function evalWhen(expr: WhenExpr, ctx: WhenContext): boolean {
  switch (expr.op) {
    case "true":
      return true;
    case "key": {
      if (!Object.hasOwn(ctx, expr.key)) return false;
      const value = ctx[expr.key];
      return typeof value === "boolean" ? value : value !== "";
    }
    case "eq": {
      if (!Object.hasOwn(ctx, expr.key)) return false;
      return ctx[expr.key] === expr.value;
    }
    case "not":
      return !evalWhen(expr.expr, ctx);
    case "and":
      return evalWhen(expr.left, ctx) && evalWhen(expr.right, ctx);
    case "or":
      return evalWhen(expr.left, ctx) || evalWhen(expr.right, ctx);
  }
}

/** `parseWhen` + `evalWhen`; a clause that does not parse is `false`. */
export function whenMatches(src: string, ctx: WhenContext): boolean {
  const expr = parseWhen(src);
  if (expr === null) return false;
  return evalWhen(expr, ctx);
}
