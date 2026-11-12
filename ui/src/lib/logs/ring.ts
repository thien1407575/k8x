/**
 * Bounded in-memory log ring (CS-15 — openspec/changes/cs-15-logs-viewer/
 * design.md §TypeScript "ring.ts"). Pure module: no React, no IPC.
 *
 * - Appended lines are SANITIZED once ({@link sanitizeLogText}) and numbered
 *   `n = 1, 2, …` (monotonic since the last `clear`, stable across drops).
 * - Caps: at most `maxLines` lines AND `maxChars` chars (Σ `text.length` +
 *   `ts.length`); the OLDEST lines are evicted first and counted in
 *   `dropped`; the newest line is always kept, even when alone it exceeds
 *   `maxChars` (never an empty view while data arrives).
 * - `version` increments on every `append` (non-empty input) and `clear`.
 * - O(1) amortised append/evict; `at(i)` is O(1) (i = 0 → oldest held).
 */
import type { LogLine } from "../api";
import { sanitizeLogText } from "./text";

/** Default line cap (03-security "logs 50k lines default"). */
export const MAX_LOG_LINES = 50_000;
/** Default char cap (≈ 32 MB of UTF-16). */
export const MAX_LOG_CHARS = 16 * 1024 * 1024;

export type StoredLine = {
  /** 1-based line number since the last clear. */
  readonly n: number;
  readonly ts: string | null;
  /** Sanitized text. */
  readonly text: string;
};

export class LogBuffer {
  readonly maxLines: number;
  readonly maxChars: number;

  constructor(maxLines: number = MAX_LOG_LINES, maxChars: number = MAX_LOG_CHARS) {
    this.maxLines = maxLines;
    this.maxChars = maxChars;
  }

  /** Lines currently held. */
  get size(): number {
    return 0;
  }

  /** Σ `text.length` + `ts.length` of held lines. */
  get chars(): number {
    return 0;
  }

  /** Lines evicted since the last clear. */
  get dropped(): number {
    return 0;
  }

  /** Lines appended since the last clear (= `n` of the newest line). */
  get total(): number {
    return 0;
  }

  /** Change counter (see module docs). */
  get version(): number {
    return 0;
  }

  /** Append in order; sanitizes and evicts per the caps. */
  append(lines: readonly LogLine[]): void {
    // STUB (cs-15 [red]).
    void lines;
    void sanitizeLogText;
  }

  /** Line at `index` (0 = oldest held), `undefined` when out of range. */
  at(index: number): StoredLine | undefined {
    void index;
    return undefined;
  }

  /** Drop everything; counters reset, `version` increments. */
  clear(): void {
    // STUB (cs-15 [red]).
  }

  /** Held lines, oldest first (copy). */
  toArray(): StoredLine[] {
    return [];
  }
}
