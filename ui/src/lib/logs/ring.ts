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

  /** Circular storage: `slots[(start + i) % cap]` = held line `i`. */
  private readonly slots: Array<StoredLine | undefined>;
  private readonly cap: number;
  private start = 0;
  private count = 0;
  private charCount = 0;
  private droppedCount = 0;
  private totalCount = 0;
  private versionCount = 0;

  constructor(maxLines: number = MAX_LOG_LINES, maxChars: number = MAX_LOG_CHARS) {
    this.maxLines = maxLines;
    this.maxChars = maxChars;
    this.cap = Math.max(1, Math.floor(maxLines));
    this.slots = new Array<StoredLine | undefined>(this.cap);
  }

  /** Lines currently held. */
  get size(): number {
    return this.count;
  }

  /** Σ `text.length` + `ts.length` of held lines. */
  get chars(): number {
    return this.charCount;
  }

  /** Lines evicted since the last clear. */
  get dropped(): number {
    return this.droppedCount;
  }

  /** Lines appended since the last clear (= `n` of the newest line). */
  get total(): number {
    return this.totalCount;
  }

  /** Change counter (see module docs). */
  get version(): number {
    return this.versionCount;
  }

  /** Append in order; sanitizes and evicts per the caps. */
  append(lines: readonly LogLine[]): void {
    if (lines.length === 0) return;
    for (const line of lines) {
      const text = sanitizeLogText(line.text);
      const ts = line.ts ?? null;
      const stored: StoredLine = { n: this.totalCount + 1, ts, text };
      const cost = text.length + (ts === null ? 0 : ts.length);
      if (this.count === this.cap) {
        // Full: overwrite the oldest slot (counts as a drop).
        this.evictOldest();
      }
      this.slots[(this.start + this.count) % this.cap] = stored;
      this.count += 1;
      this.charCount += cost;
      this.totalCount += 1;
      // Char cap: evict oldest, but never the newest line.
      while (this.charCount > this.maxChars && this.count > 1) {
        this.evictOldest();
      }
    }
    this.versionCount += 1;
  }

  /** Line at `index` (0 = oldest held), `undefined` when out of range. */
  at(index: number): StoredLine | undefined {
    if (index < 0 || index >= this.count) return undefined;
    return this.slots[(this.start + index) % this.cap];
  }

  /** Drop everything; counters reset, `version` increments. */
  clear(): void {
    this.slots.fill(undefined);
    this.start = 0;
    this.count = 0;
    this.charCount = 0;
    this.droppedCount = 0;
    this.totalCount = 0;
    this.versionCount += 1;
  }

  /** Held lines, oldest first (copy). */
  toArray(): StoredLine[] {
    const out: StoredLine[] = [];
    for (let i = 0; i < this.count; i += 1) {
      const line = this.slots[(this.start + i) % this.cap];
      if (line) out.push(line);
    }
    return out;
  }

  /** Remove the oldest held line (caller guarantees `count > 0`). */
  private evictOldest(): void {
    const old = this.slots[this.start];
    if (old) {
      this.charCount -= old.text.length + (old.ts === null ? 0 : old.ts.length);
      this.slots[this.start] = undefined;
    }
    this.start = (this.start + 1) % this.cap;
    this.count -= 1;
    this.droppedCount += 1;
  }
}
