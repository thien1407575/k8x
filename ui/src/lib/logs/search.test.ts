/**
 * CS-15 acceptance tests — log search (literal default, regex through the
 * CS-06 ReDoS guard) — openspec/changes/cs-15-logs-viewer/design.md
 * §TypeScript "search.ts".
 */
import { describe, expect, it } from "vitest";
import {
  MAX_LITERAL_QUERY,
  MAX_RANGES_PER_LINE,
  MAX_SEARCH_MATCHES,
  compileLogQuery,
  findMatches,
  highlightSegments,
  stepMatch,
  type CompiledQuery,
} from "./search";
import { LogBuffer } from "./ring";

function compiled(source: string, mode: "literal" | "regex" = "literal"): CompiledQuery {
  const r = compileLogQuery(source, mode);
  if (r === null || !r.ok) throw new Error(`expected a compiled query for ${source}`);
  return r.query;
}

function buffer(texts: string[]): LogBuffer {
  const b = new LogBuffer();
  b.append(texts.map((text) => ({ ts: null, text })));
  return b;
}

describe("compileLogQuery", () => {
  it("returns null for an empty query", () => {
    expect(compileLogQuery("", "literal")).toBeNull();
    expect(compileLogQuery("", "regex")).toBeNull();
  });

  it("literal is a case-insensitive substring — regex metacharacters are plain text", () => {
    const q = compiled("Error (x)");
    expect(q.mode).toBe("literal");
    expect(q.matches("an ERROR (X) happened")).toBe(true);
    expect(q.matches("an error x happened")).toBe(false);
    expect(compiled(".*").matches("abc")).toBe(false);
    expect(compiled(".*").matches("a.*b")).toBe(true);
  });

  it("rejects an over-long literal query", () => {
    expect(MAX_LITERAL_QUERY).toBe(1024);
    const r = compileLogQuery("x".repeat(MAX_LITERAL_QUERY + 1), "literal");
    expect(r).not.toBeNull();
    expect(r?.ok).toBe(false);
    expect(compileLogQuery("x".repeat(MAX_LITERAL_QUERY), "literal")?.ok).toBe(true);
  });

  it("regex mode compiles through the CS-06 ReDoS guard (case-insensitive)", () => {
    const q = compiled("time(out)?\\s+after", "regex");
    expect(q.mode).toBe("regex");
    expect(q.matches("gateway TIMEOUT after 3s")).toBe(true);
    for (const evil of ["(a+)+$", "(a|aa)+", "(\\w+\\s?)+$", "(a)\\1"]) {
      const r = compileLogQuery(evil, "regex");
      expect(r?.ok, evil).toBe(false);
      if (r !== null && !r.ok) expect(r.message.length).toBeGreaterThan(0);
    }
    const bad = compileLogQuery("([unclosed", "regex");
    expect(bad?.ok).toBe(false);
  });
});

describe("ranges / highlightSegments", () => {
  it("literal ranges cover every occurrence, case-insensitively", () => {
    expect(compiled("ab").ranges("xABxabx")).toEqual([
      [1, 3],
      [4, 6],
    ]);
  });

  it("regex ranges skip zero-length matches and are capped per line", () => {
    expect(compiled("x*", "regex").ranges("axxb")).toEqual([[1, 3]]);
    expect(MAX_RANGES_PER_LINE).toBe(100);
    expect(compiled("a").ranges("a".repeat(500))).toHaveLength(MAX_RANGES_PER_LINE);
  });

  it("splits text into plain and hit segments", () => {
    expect(highlightSegments("say Hello hello!", compiled("hello"))).toEqual([
      { text: "say ", hit: false },
      { text: "Hello", hit: true },
      { text: " ", hit: false },
      { text: "hello", hit: true },
      { text: "!", hit: false },
    ]);
    expect(highlightSegments("plain", null)).toEqual([{ text: "plain", hit: false }]);
    expect(highlightSegments("plain", compiled("zzz"))).toEqual([{ text: "plain", hit: false }]);
  });
});

describe("findMatches / stepMatch", () => {
  it("returns matching buffer indices in order", () => {
    const b = buffer(["GET /a 200", "POST /b 500", "GET /c 500", "noise"]);
    expect(findMatches(b, compiled("500"))).toEqual({ lines: [1, 2], capped: false });
    expect(findMatches(b, compiled("^GET", "regex"))).toEqual({ lines: [0, 2], capped: false });
  });

  it("matches the sanitized text, never the timestamp", () => {
    const b = new LogBuffer();
    b.append([
      { ts: "2026-11-12T09:00:00Z", text: "\u001b[31mERROR\u001b[0m" },
      { ts: "2026-11-12T09:00:01Z", text: "ok" },
    ]);
    expect(findMatches(b, compiled("31m")).lines).toEqual([]);
    expect(findMatches(b, compiled("ERROR")).lines).toEqual([0]);
    expect(findMatches(b, compiled("2026")).lines).toEqual([]);
  });

  it("caps the match list", () => {
    expect(MAX_SEARCH_MATCHES).toBe(10_000);
    const b = buffer(Array.from({ length: MAX_SEARCH_MATCHES + 5 }, () => "hit"));
    const m = findMatches(b, compiled("hit"));
    expect(m.lines).toHaveLength(MAX_SEARCH_MATCHES);
    expect(m.capped).toBe(true);
  });

  it("steps forward/backward with wrap-around", () => {
    const m = [2, 5, 9];
    expect(stepMatch([], null, 1)).toBeNull();
    expect(stepMatch(m, null, 1)).toBe(2);
    expect(stepMatch(m, null, -1)).toBe(9);
    expect(stepMatch(m, 2, 1)).toBe(5);
    expect(stepMatch(m, 9, 1)).toBe(2);
    expect(stepMatch(m, 2, -1)).toBe(9);
    expect(stepMatch(m, 6, 1)).toBe(9); // current not a match → nearest after
    expect(stepMatch(m, 6, -1)).toBe(5); // → nearest before
    expect(stepMatch(m, 10, 1)).toBe(2); // wraps
  });
});
