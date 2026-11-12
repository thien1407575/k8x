/**
 * Column filters (CS-06b-1, UXR-29 #3) — pure, no I/O.
 *
 * A term `[!]<column><op><value>` filters already-loaded rows on ONE visible
 * column (client-side, chip `local`). Contract: openspec/changes/
 * cs-06b-1-filter-kubectl/design.md §Column filters (frozen):
 *
 * - Columns: `status`, `name`, `namespace` (alias `ns`), `ready`, `restarts`,
 *   `node`, `ip`, `age`. A term is a column term ONLY when its leading
 *   `[A-Za-z]+` run is one of these names (case-sensitive) immediately
 *   followed by an operator; anything else stays a free-text term
 *   (back-compat: `nginx:1.25`, `app=web` are text).
 * - Operators (longest match first): `>=` `<=` `!=` `:` `=` `>` `<`.
 * - Unknown column + `>`/`<`/`>=`/`<=` (`restart>3`) → error naming the
 *   column and listing the valid ones (a typo must not silently match
 *   nothing). Unknown column + `:`/`=`/`!=` → text term.
 * - Value: non-empty, ≤ {@link MAX_COLUMN_VALUE_LENGTH} chars.
 * - Per column:
 *   - string (`status`, `name`, `namespace`, `node`, `ip`): `:` = case-
 *     insensitive substring, `=` = case-insensitive equality, `!=` = its
 *     negation; `> < >= <=` → error. `null` cell (node/ip) = `""`.
 *   - `restarts`: value = 1–9 ASCII digits; every operator; `:` ≡ `=`.
 *   - `age`: value = duration (see {@link parseDuration}); only `> < >= <=`
 *     against `ageSecs`; `null` age never matches (before `!`).
 *   - `ready`: value `n/n` (literal: all containers ready, i.e. numerator ===
 *     denominator) or `<int>/<int>`; only `:` `=` `!=` (`:` ≡ `=`). A row whose
 *     `ready` is not `<int>/<int>` never matches (before `!`).
 * - `!` prefix negates the whole term (after the cell comparison).
 * No regex is built from user input here (no ReDoS surface).
 */
import type { PodRow } from "../api";

export const COLUMN_NAMES = [
  "status",
  "name",
  "namespace",
  "ready",
  "restarts",
  "node",
  "ip",
  "age",
] as const;
export type ColumnName = (typeof COLUMN_NAMES)[number];

/** Accepted spellings → canonical column (`ns` is the only alias). */
export const COLUMN_ALIASES: Readonly<Record<string, ColumnName>> = { ns: "namespace" };

export type ColumnOp = ":" | "=" | "!=" | ">" | "<" | ">=" | "<=";

export type ColumnTerm = {
  kind: "column";
  column: ColumnName;
  op: ColumnOp;
  /** Raw value text as typed (validated for the column; canonical column name). */
  value: string;
  negate: boolean;
};

export const MAX_COLUMN_VALUE_LENGTH = 253;
/** Max characters of a duration literal (`1h30m`, `2d`). */
export const MAX_DURATION_LENGTH = 32;

/**
 * Result of {@link parseColumnTerm}: `null` = not a column term (caller keeps
 * it as free text); `ok:false` = a column term with an error (`message` names
 * the column/operator/value problem — never echoes more than the token).
 */
export type ColumnParse = { ok: true; term: ColumnTerm } | { ok: false; message: string } | null;

/** Operators, longest match first (design.md §Grammar v2). */
const COLUMN_OPS: readonly ColumnOp[] = [">=", "<=", "!=", ":", "=", ">", "<"];

function isAsciiDigit(c: string): boolean {
  return c >= "0" && c <= "9";
}

/** 1–`max` ASCII digits, nothing else (hand-written scan — no regex). */
function isDigitRun(s: string, max: number): boolean {
  if (s.length === 0 || s.length > max) return false;
  for (let i = 0; i < s.length; i++) {
    if (!isAsciiDigit(s[i])) return false;
  }
  return true;
}

/** `<int>/<int>` → the two numbers, or `null` when malformed. */
function splitFraction(s: string): [number, number] | null {
  const slash = s.indexOf("/");
  if (slash < 0 || slash !== s.lastIndexOf("/")) return null;
  const a = s.slice(0, slash);
  const b = s.slice(slash + 1);
  if (!isDigitRun(a, 9) || !isDigitRun(b, 9)) return null;
  return [Number(a), Number(b)];
}

function isComparison(op: ColumnOp): boolean {
  return op === ">" || op === "<" || op === ">=" || op === "<=";
}

/**
 * Parse a duration: one or more `<digits><unit>` groups, unit ∈ `s m h d`,
 * each digit run 1–9 digits, no sign/space/fraction, total length ≤
 * {@link MAX_DURATION_LENGTH}; returns seconds or `null` when invalid.
 * Hand-written scan — no regex. Examples: `45s`→45, `10m`→600,
 * `1h30m`→5400, `2d`→172800; `10`, `m`, `10x`, `""` → `null`.
 */
export function parseDuration(text: string): number | null {
  if (text.length === 0 || text.length > MAX_DURATION_LENGTH) return null;
  let total = 0;
  let i = 0;
  while (i < text.length) {
    let digits = 0;
    let n = 0;
    while (i < text.length && isAsciiDigit(text[i])) {
      n = n * 10 + (text.charCodeAt(i) - 48);
      digits += 1;
      i += 1;
      if (digits > 9) return null; // digit runs are capped at 9
    }
    if (digits === 0 || i >= text.length) return null;
    const unit = text[i];
    i += 1;
    const mult =
      unit === "s" ? 1 : unit === "m" ? 60 : unit === "h" ? 3600 : unit === "d" ? 86_400 : null;
    if (mult === null) return null;
    total += n * mult;
  }
  return total;
}

/**
 * Classify one term body (the token text with any leading `!` already
 * removed; `negate` carries it). See the module header for the rules.
 */
export function parseColumnTerm(body: string, negate: boolean): ColumnParse {
  // Leading [A-Za-z]+ run (case-sensitive) — anything else stays free text.
  let i = 0;
  while (i < body.length) {
    const c = body[i];
    if ((c >= "a" && c <= "z") || (c >= "A" && c <= "Z")) i += 1;
    else break;
  }
  if (i === 0) return null;
  const typedName = body.slice(0, i);
  const rest = body.slice(i);

  let op: ColumnOp | null = null;
  for (const candidate of COLUMN_OPS) {
    if (rest.startsWith(candidate)) {
      op = candidate;
      break;
    }
  }

  const canonical: ColumnName | undefined = (COLUMN_NAMES as readonly string[]).includes(typedName)
    ? (typedName as ColumnName)
    : Object.prototype.hasOwnProperty.call(COLUMN_ALIASES, typedName)
      ? COLUMN_ALIASES[typedName]
      : undefined;

  if (canonical === undefined) {
    // A typo with a comparison operator must not silently hide every row.
    if (op !== null && isComparison(op)) {
      return {
        ok: false,
        message: `unknown column \`${typedName}\` — valid columns: ${COLUMN_NAMES.join(", ")}`,
      };
    }
    return null; // unknown name + `:`/`=`/`!=` (or no op) → free text (CS-06)
  }
  if (op === null) return null; // known name but no operator → free text

  const value = rest.slice(op.length);
  if (value === "") {
    return { ok: false, message: `column \`${canonical}\` needs a value after the operator` };
  }
  if (value.length > MAX_COLUMN_VALUE_LENGTH) {
    return {
      ok: false,
      message: `column value is too long (max ${MAX_COLUMN_VALUE_LENGTH} characters)`,
    };
  }

  switch (canonical) {
    case "status":
    case "name":
    case "namespace":
    case "node":
    case "ip":
      if (isComparison(op)) {
        return {
          ok: false,
          message: `column \`${canonical}\` does not support \`${op}\` — use : (contains), = (equals) or !=`,
        };
      }
      break;
    case "restarts":
      if (!isDigitRun(value, 9)) {
        return {
          ok: false,
          message: "column `restarts` needs a number (1–9 digits), e.g. restarts>3",
        };
      }
      break;
    case "age":
      if (!isComparison(op)) {
        return { ok: false, message: "column `age` only supports > < >= <= (e.g. age<10m)" };
      }
      if (parseDuration(value) === null) {
        return { ok: false, message: "column `age` needs a duration like 10m, 1h30m or 2d" };
      }
      break;
    case "ready":
      if (isComparison(op)) {
        return { ok: false, message: "column `ready` only supports : = != (e.g. ready!=n/n)" };
      }
      if (value !== "n/n" && splitFraction(value) === null) {
        return { ok: false, message: "column `ready` needs n/n (all ready) or a fraction like 1/2" };
      }
      break;
  }
  return { ok: true, term: { kind: "column", column: canonical, op, value, negate } };
}

/** Does `row` satisfy `term` (including `negate`)? Never throws. */
export function matchColumn(row: PodRow, term: ColumnTerm): boolean {
  let matched = false;
  switch (term.column) {
    case "status":
    case "name":
    case "namespace":
    case "node":
    case "ip": {
      // null cells (node/ip) behave as "" — before negation.
      const cell = (row[term.column] ?? "").toLowerCase();
      const value = term.value.toLowerCase();
      matched =
        term.op === ":" ? cell.includes(value) : term.op === "=" ? cell === value : cell !== value;
      break;
    }
    case "restarts": {
      const n = Number(term.value);
      const cell = row.restarts;
      switch (term.op) {
        case ":":
        case "=":
          matched = cell === n;
          break;
        case "!=":
          matched = cell !== n;
          break;
        case ">":
          matched = cell > n;
          break;
        case "<":
          matched = cell < n;
          break;
        case ">=":
          matched = cell >= n;
          break;
        case "<=":
          matched = cell <= n;
          break;
      }
      break;
    }
    case "age": {
      // null/absent age never matches (before `!`); values were validated at parse.
      const secs = row.ageSecs;
      const limit = parseDuration(term.value);
      if (secs != null && limit !== null) {
        switch (term.op) {
          case ">":
            matched = secs > limit;
            break;
          case "<":
            matched = secs < limit;
            break;
          case ">=":
            matched = secs >= limit;
            break;
          case "<=":
            matched = secs <= limit;
            break;
          default:
            matched = false; // `: = !=` are parse errors; defence in depth
        }
      }
      break;
    }
    case "ready": {
      // A cell that is not <int>/<int> never matches (before `!`).
      const cell = splitFraction(row.ready);
      if (cell !== null) {
        const want = term.value === "n/n" ? null : splitFraction(term.value);
        const equal =
          term.value === "n/n"
            ? cell[0] === cell[1]
            : want !== null && cell[0] === want[0] && cell[1] === want[1];
        matched = term.op === "!=" ? !equal : equal;
      }
      break;
    }
  }
  return term.negate ? !matched : matched;
}

/** Chip / route label: `[!]<canonical column><op><value>` (e.g. `namespace:web`). */
export function columnTermLabel(term: ColumnTerm): string {
  return `${term.negate ? "!" : ""}${term.column}${term.op}${term.value}`;
}
