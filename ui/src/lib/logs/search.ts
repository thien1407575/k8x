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
/**
 * Regex mode matches only the first N chars of a line (security review H1:
 * cluster-controlled lines are up to 16 KiB; a guarded two-quantifier
 * pattern is cubic in the subject length). Literal mode is unbounded.
 */
export const MAX_REGEX_SUBJECT = 512;
/** Main-thread time budget of one {@link advanceSearch} run (ms). */
export const SEARCH_BUDGET_MS = 50;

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
  if (source.length === 0) return null;
  if (mode === "literal") {
    if (source.length > MAX_LITERAL_QUERY) {
      return { ok: false, message: `search text is too long (max ${MAX_LITERAL_QUERY} characters)` };
    }
    const needle = source.toLowerCase();
    return {
      ok: true,
      query: {
        mode: "literal",
        matches: (text) => text.toLowerCase().includes(needle),
        ranges: (text) => literalRanges(text.toLowerCase(), needle),
      },
    };
  }
  // Regex ONLY through the CS-06 ReDoS guard; its message passes through.
  const compiled = compileSafeRegex(source);
  if (!compiled.ok) return { ok: false, message: compiled.message };
  const re = compiled.re;
  // Security review H1: the CS-06 guard still allows two unbounded
  // quantifiers (cubic on long input) — regex only sees a bounded prefix.
  return {
    ok: true,
    query: {
      mode: "regex",
      matches: (text) => re.test(text.slice(0, MAX_REGEX_SUBJECT)),
      ranges: (text) => regexRanges(text.slice(0, MAX_REGEX_SUBJECT), re),
    },
  };
}

/** Non-overlapping case-insensitive substring hits, capped per line. */
function literalRanges(lowerText: string, needle: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let pos = lowerText.indexOf(needle);
  while (pos !== -1 && ranges.length < MAX_RANGES_PER_LINE) {
    ranges.push([pos, pos + needle.length]);
    pos = lowerText.indexOf(needle, pos + needle.length);
  }
  return ranges;
}

/** Regex hits in order; zero-length matches skipped; capped per line. */
function regexRanges(text: string, re: RegExp): Array<[number, number]> {
  // A private global copy: the guarded `re` itself stays non-global/stateless.
  const global = new RegExp(re.source, `${re.flags}g`);
  const ranges: Array<[number, number]> = [];
  let match = global.exec(text);
  while (match !== null && ranges.length < MAX_RANGES_PER_LINE) {
    if (match[0].length > 0) {
      ranges.push([match.index, match.index + match[0].length]);
    }
    if (global.lastIndex === match.index) global.lastIndex += 1; // zero-length
    match = global.exec(text);
  }
  return ranges;
}

/** Matching line indices of `buffer` (oldest first). */
export function findMatches(buffer: LogBuffer, query: CompiledQuery): MatchSet {
  const lines: number[] = [];
  for (let i = 0; i < buffer.size; i += 1) {
    const line = buffer.at(i);
    if (line && query.matches(line.text)) {
      if (lines.length >= MAX_SEARCH_MATCHES) return { lines, capped: true };
      lines.push(i);
    }
  }
  return { lines, capped: false };
}

/**
 * Incremental, time-budgeted search state (security review H1/L1). Matches
 * are kept as stable line numbers `n` so new batches only scan the lines
 * appended since the previous run, and evicted lines simply fall off.
 */
export type SearchState = {
  readonly query: CompiledQuery;
  /** Matching line numbers (`StoredLine.n`), ascending. */
  readonly matchedNs: readonly number[];
  /** Highest line number already scanned. */
  readonly scannedThrough: number;
  /** Clear detection: `buffer.total` seen by the last run. */
  readonly seenTotal: number;
  /** Mapped to current buffer indices. */
  readonly set: MatchSet;
  /** The budget ran out — the query is not run again (show an error). */
  readonly timedOut: boolean;
};

const defaultNow = (): number => performance.now();

/**
 * Advance `prev` over the lines appended since it ran. Starts over for a new
 * `query` or a cleared buffer. A timed-out state for the same query is
 * returned unchanged (never re-run). `budgetMs` bounds this call's work.
 */
export function advanceSearch(
  prev: SearchState | null,
  buffer: LogBuffer,
  query: CompiledQuery,
  budgetMs: number = SEARCH_BUDGET_MS,
  now: () => number = defaultNow,
): SearchState {
  const fresh = prev === null || prev.query !== query || buffer.total < prev.seenTotal;
  if (!fresh && prev.timedOut) return prev;
  const firstN = buffer.at(0)?.n ?? buffer.total + 1;
  const kept = fresh ? [] : prev.matchedNs.filter((n) => n >= firstN);
  let capped = fresh ? false : prev.set.capped;
  let scannedThrough = fresh ? 0 : prev.scannedThrough;
  let timedOut = false;
  const deadline = now() + budgetMs;
  for (let i = Math.max(0, scannedThrough + 1 - firstN); i < buffer.size && !capped; i += 1) {
    if (now() > deadline) {
      timedOut = true;
      break;
    }
    const line = buffer.at(i);
    if (line === undefined) break;
    if (query.matches(line.text)) {
      if (kept.length >= MAX_SEARCH_MATCHES) {
        capped = true;
        break;
      }
      kept.push(line.n);
    }
    scannedThrough = line.n;
  }
  return {
    query,
    matchedNs: kept,
    scannedThrough,
    seenTotal: buffer.total,
    set: { lines: kept.map((n) => n - firstN), capped },
    timedOut,
  };
}

/**
 * Next (`1`) / previous (`-1`) match index relative to `current` (a buffer
 * index or `null`), wrapping around. `null` when `matches` is empty.
 * With `current === null`: `1` → first, `-1` → last.
 * With `current` not in `matches`: the nearest match after (`1`) / before
 * (`-1`) it, wrapping.
 */
export function stepMatch(matches: readonly number[], current: number | null, direction: 1 | -1): number | null {
  if (matches.length === 0) return null;
  if (current === null) return direction === 1 ? matches[0] : matches[matches.length - 1];
  const idx = matches.indexOf(current);
  if (idx !== -1) {
    return matches[(idx + direction + matches.length) % matches.length];
  }
  // `current` is not a match: nearest after/before, wrapping.
  const after = matches.findIndex((v) => v > current);
  if (direction === 1) return after === -1 ? matches[0] : matches[after];
  if (after === -1) return matches[matches.length - 1];
  if (after === 0) return matches[matches.length - 1];
  return matches[after - 1];
}

/** Split `text` into plain/hit segments for rendering (`query` null → one plain segment). */
export function highlightSegments(text: string, query: CompiledQuery | null): Segment[] {
  if (query === null) return [{ text, hit: false }];
  const ranges = query.ranges(text);
  if (ranges.length === 0) return [{ text, hit: false }];
  const segments: Segment[] = [];
  let pos = 0;
  for (const [start, end] of ranges) {
    if (start > pos) segments.push({ text: text.slice(pos, start), hit: false });
    segments.push({ text: text.slice(start, end), hit: true });
    pos = end;
  }
  if (pos < text.length) segments.push({ text: text.slice(pos), hit: false });
  return segments;
}
