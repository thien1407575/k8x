/**
 * cs-ui-q3 [red] slice q3-7 acceptance: one nil glyph (principle 3). The glyph
 * is already the em dash everywhere, but declared as separate string
 * literals. All UI components (App.tsx and components, not lib formatters) must use `EMPTY_GLYPH`
 * so the glyph can never drift. Comments are ignored. Planner-owned, READ-ONLY.
 */
import { describe, expect, it } from "vitest";
import { EMPTY_GLYPH } from "./lib/table/emptyGlyph";
import { NO_VALUE } from "./lib/metrics/usage";

const sources = import.meta.glob(
  ["./App.tsx", "./components/**/*.tsx", "!./**/*.test.tsx"],
  { query: "?raw", import: "default", eager: true },
) as Record<string, string>;

const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");

describe("one nil glyph (q3-7)", () => {
  it("NO_VALUE is the shared EMPTY_GLYPH", () => {
    expect(NO_VALUE).toBe(EMPTY_GLYPH);
  });

  it("no UI file declares its own em-dash string literal", () => {
    const hits: string[] = [];
    for (const [file, code] of Object.entries(sources)) {
      strip(code)
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (/(["'`])—\1/.test(line) || /\\u2014/i.test(line)) hits.push(`${file}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
