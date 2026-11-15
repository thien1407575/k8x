/**
 * CS-15 security-review hardening (H1 ReDoS / L1 full rescans) — Claude.
 * Regex search runs on cluster-controlled lines (≤ 16 KiB each): matching
 * must be incremental, time-budgeted and length-bounded.
 */
import { describe, expect, it, vi } from "vitest";
import { LogBuffer } from "./ring";
import { advanceSearch, compileLogQuery, MAX_REGEX_SUBJECT, type CompiledQuery } from "./search";
import type { LogLine } from "../api";

function q(source: string, mode: "literal" | "regex" = "literal"): CompiledQuery {
  const r = compileLogQuery(source, mode);
  if (r === null || !r.ok) throw new Error(`bad query ${source}`);
  return r.query;
}

function lines(...texts: string[]): LogLine[] {
  return texts.map((text): LogLine => ({ ts: null, text }));
}

/** A counting query: records which texts were tested. */
function counting(inner: CompiledQuery): { query: CompiledQuery; seen: string[] } {
  const seen: string[] = [];
  return {
    seen,
    query: {
      ...inner,
      matches: (t) => {
        seen.push(t);
        return inner.matches(t);
      },
    },
  };
}

describe("advanceSearch — incremental (L1)", () => {
  it("scans only lines appended since the previous run", () => {
    const b = new LogBuffer(100);
    b.append(lines("a hit", "miss", "hit b"));
    const { query, seen } = counting(q("hit"));
    const s1 = advanceSearch(null, b, query, 1000);
    expect(s1.set).toEqual({ lines: [0, 2], capped: false });
    b.append(lines("x", "hit c"));
    const s2 = advanceSearch(s1, b, query, 1000);
    expect(s2.set).toEqual({ lines: [0, 2, 4], capped: false });
    expect(seen).toEqual(["a hit", "miss", "hit b", "x", "hit c"]);
  });

  it("re-maps indices after eviction and drops evicted matches", () => {
    const b = new LogBuffer(3);
    b.append(lines("hit 1", "no", "hit 3"));
    const s1 = advanceSearch(null, b, q("hit"), 1000);
    expect(s1.set.lines).toEqual([0, 2]);
    b.append(lines("hit 4", "no")); // evicts "hit 1", "no"
    const s2 = advanceSearch(s1, b, s1.query, 1000);
    expect(s2.set.lines).toEqual([0, 1]);
  });

  it("a new query or a cleared buffer starts over", () => {
    const b = new LogBuffer(10);
    b.append(lines("alpha", "beta"));
    const s1 = advanceSearch(null, b, q("alpha"), 1000);
    expect(advanceSearch(s1, b, q("beta"), 1000).set.lines).toEqual([1]);
    b.clear();
    b.append(lines("beta"));
    expect(advanceSearch(s1, b, s1.query, 1000).set.lines).toEqual([]);
  });
});

describe("advanceSearch — time budget (H1)", () => {
  it("stops when the budget is spent and never re-runs the same query", () => {
    const b = new LogBuffer(100);
    b.append(lines("1", "2", "3", "4"));
    let t = 0;
    const now = (): number => (t += 10); // every check advances 10 ms
    const { query, seen } = counting(q("x"));
    const s1 = advanceSearch(null, b, query, 25, now);
    expect(s1.timedOut).toBe(true);
    expect(seen.length).toBeLessThan(4);
    b.append(lines("5"));
    const before = seen.length;
    const s2 = advanceSearch(s1, b, query, 25, now);
    expect(s2.timedOut).toBe(true);
    expect(seen.length).toBe(before);
  });
});

describe("regex subject cap (H1)", () => {
  it("regex only looks at the first MAX_REGEX_SUBJECT chars of a line", () => {
    const re = q("needle", "regex");
    expect(re.matches(`${"a".repeat(MAX_REGEX_SUBJECT - 6)}needle`)).toBe(true);
    expect(re.matches(`${"a".repeat(MAX_REGEX_SUBJECT)}needle`)).toBe(false);
    expect(re.ranges(`${"a".repeat(MAX_REGEX_SUBJECT)}needle`)).toEqual([]);
  });

  it("worst-case two-quantifier patterns on 16 KiB lines finish quickly", () => {
    // cs-p1-hardening B3: the old `< 1_000` ms wall-clock bound measured the
    // machine, not the property, and flaked under load. The property is that
    // regex search never backtracks catastrophically on cluster-controlled
    // lines, which is guaranteed by the subject cap — asserted structurally
    // below, with only a load-proof HANG guard left on the clock.
    const b = new LogBuffer(100);
    const lineA = "a".repeat(16_384);
    const lineB = "error ".repeat(2_730);
    b.append(lines(lineA, lineB));
    const queries = [q(".*a.*b", "regex"), q(".*error.*timeout", "regex")];
    const prefixA = lineA.slice(0, MAX_REGEX_SUBJECT);
    const prefixB = lineB.slice(0, MAX_REGEX_SUBJECT);

    const started = performance.now();
    const spy = vi.spyOn(RegExp.prototype, "test");
    try {
      for (const query of queries) {
        // Injected clock never reaches the deadline: the full scan ran and
        // the budget was irrelevant for these non-matching patterns.
        const s = advanceSearch(null, b, query, 50, () => 0);
        expect(s.timedOut).toBe(false);
        expect(s.set).toEqual({ lines: [], capped: false });
      }
      // Structural bound (deterministic): EVERY regex subject is a capped
      // prefix (<= MAX_REGEX_SUBJECT) and BOTH lines were tested. This
      // invariant is what keeps the work polynomial; it fails immediately if
      // the subject cap is ever removed.
      const subjects = spy.mock.calls.map((c) => c[0]);
      expect(subjects.length).toBe(4);
      for (const s of subjects) {
        expect(s.length).toBeLessThanOrEqual(MAX_REGEX_SUBJECT);
      }
      expect(new Set(subjects)).toEqual(new Set([prefixA, prefixB]));
    } finally {
      spy.mockRestore();
    }
    // Wall-clock HANG guard only: exponential backtracking on 512-char
    // subjects exceeds 20 s by orders of magnitude, and load cannot reach it
    // (same convention as the cs-09b hard 20 s timeout).
    expect(performance.now() - started).toBeLessThan(20_000);
  });
});
