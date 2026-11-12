/**
 * Log search (CS-15 — openspec/changes/cs-15-logs-viewer/design.md
 * §TypeScript "search.ts", UXR-6). Pure module: no React, no IPC.
 *
 * - `literal` (default): case-insensitive substring; ≤ {@link MAX_LITERAL_QUERY}
 *   chars (else `{ ok: false }`).
 * - `regex`: compiled ONLY through `compileSafeRegex` (CS-06 ReDoS guard,
 *   case-insensitive); its error message is passed through verbatim.
 * - Matching runs on the SANITIZED text held by {@link LogBuffer} (never on
 *   the timestamp).
 * - `findMatches` returns buffer indices (0 = oldest held) of matching
 *   lines, at most {@link MAX_SEARCH_MATCHES} (`capped: true` beyond).
 * - `ranges` returns non-overlapping `[start, end)` hits in order, at most
 *   {@link MAX_RANGES_PER_LINE}; zero-length regex matches are skipped.
 */
import { compileSafeRegex } from "../filter/regex";
import type { LogBuffer } from "./ring";

export const MAX_SEARCH_MATCHES = 10_000;
export const MAX_LITERAL_QUERY = 1024;
export const MAX_RANGES_PER_LINE = 100;

export type SearchMode = "literal" | "regex";

export type CompiledQuery = {
  readonly mode: SearchMode;
  /** True when `text` contains at least one hit. */
  matches: (text: string) => boolean;
  /** Hit ranges `[start, end)` within `text`. */
  ranges: (text: string) => Array<[number, number]>;
};

export type QueryResult = { ok: true; query: CompiledQuery } | { ok: false; message: string };

export type MatchSet = { lines: number[]; capped: boolean };

export type Segment = { text: string; hit: boolean };

/** `null` for an empty source (no search active). */
export function compileLogQuery(source: string, mode: SearchMode): QueryResult | null {
  // STUB (cs-15 [red]).
  void source;
  void mode;
  void compileSafeRegex;
  return null;
}

/** Matching line indices of `buffer` (oldest first). */
export function findMatches(buffer: LogBuffer, query: CompiledQuery): MatchSet {
  // STUB (cs-15 [red]).
  void buffer;
  void query;
  return { lines: [], capped: false };
}

/**
 * Next (`1`) / previous (`-1`) match index relative to `current` (a buffer
 * index or `null`), wrapping around. `null` when `matches` is empty.
 * With `current === null`: `1` → first, `-1` → last.
 * With `current` not in `matches`: the nearest match after (`1`) / before
 * (`-1`) it, wrapping.
 */
export function stepMatch(matches: readonly number[], current: number | null, direction: 1 | -1): number | null {
  // STUB (cs-15 [red]).
  void matches;
  void current;
  void direction;
  return null;
}

/** Split `text` into plain/hit segments for rendering (`query` null → one plain segment). */
export function highlightSegments(text: string, query: CompiledQuery | null): Segment[] {
  // STUB (cs-15 [red]).
  void query;
  return [{ text, hit: false }];
}
