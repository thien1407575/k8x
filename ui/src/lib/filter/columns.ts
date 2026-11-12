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

/**
 * Parse a duration: one or more `<digits><unit>` groups, unit ∈ `s m h d`,
 * each digit run 1–9 digits, no sign/space/fraction, total length ≤
 * {@link MAX_DURATION_LENGTH}; returns seconds or `null` when invalid.
 * Hand-written scan — no regex. Examples: `45s`→45, `10m`→600,
 * `1h30m`→5400, `2d`→172800; `10`, `m`, `10x`, `""` → `null`.
 */
export function parseDuration(text: string): number | null {
  void text;
  return null; // CS-06b-1 STUB
}

/**
 * Classify one term body (the token text with any leading `!` already
 * removed; `negate` carries it). See the module header for the rules.
 */
export function parseColumnTerm(body: string, negate: boolean): ColumnParse {
  void body;
  void negate;
  return null; // CS-06b-1 STUB — everything stays a text term
}

/** Does `row` satisfy `term` (including `negate`)? Never throws. */
export function matchColumn(row: PodRow, term: ColumnTerm): boolean {
  void row;
  void term;
  return false; // CS-06b-1 STUB
}

/** Chip / route label: `[!]<canonical column><op><value>` (e.g. `namespace:web`). */
export function columnTermLabel(term: ColumnTerm): string {
  void term;
  return ""; // CS-06b-1 STUB
}
