/**
 * cs-ui-q1 acceptance — no emoji / unicode glyph used as an icon in
 * production UI code (DECISIONS #36; ui-quality.md §4; checklist #11;
 * openspec/changes/cs-ui-q1-quality-gaps/design.md §Glyph inventory).
 *
 * Scans the source of every non-test `.ts`/`.tsx` under `src/` with comments
 * stripped. Typography stays allowed (`·` `—` `…` `→` `≤` `⇄` …): only the
 * icon blocks of `testing/glyphs.ts` are banned, plus a `.tsx` line that is
 * nothing but an arrow (an arrow drawn as a button icon).
 */
import { describe, expect, it } from "vitest";
import { ICON_GLYPH, STANDALONE_ARROW_LINE } from "./testing/glyphs";

const sources = import.meta.glob(["./**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}", "!./testing/**", "!./lib/bindings.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
}

function offending(file: string, code: string): string[] {
  return stripComments(code)
    .split(/\r?\n/)
    .map((line, i) => ({ line, n: i + 1 }))
    .filter(({ line }) => ICON_GLYPH.test(line) || (file.endsWith(".tsx") && STANDALONE_ARROW_LINE.test(line)))
    .map(({ line, n }) => `${n}: ${line.trim()}`);
}

describe("no glyph icons", () => {
  it("scans the production UI sources", () => {
    const files = Object.keys(sources);
    expect(files).toContain("./App.tsx");
    expect(files).toContain("./components/PodsTable.tsx");
    expect(files).toContain("./components/icons/Icon.tsx");
    expect(files.some((f) => f.includes(".test."))).toBe(false);
  });

  it("the detector bans the icon glyphs and keeps typography", () => {
    for (const g of ["⚠", "✕", "✓", "ⓘ", "●", "⬤", "◌", "◆", "⟳", "▸", "⋯", "×", "✦", "🔒", "⚠️"]) {
      expect(ICON_GLYPH.test(g), g).toBe(true);
    }
    for (const t of ["·", "—", "…", "→", "←", "↑", "↓", "≤", "≥", "⇄", "⇒", "Σ", "§", "–", "a/b"]) {
      expect(ICON_GLYPH.test(t), t).toBe(false);
    }
    expect(STANDALONE_ARROW_LINE.test("          ↑")).toBe(true);
    expect(STANDALONE_ARROW_LINE.test('label = "↑";')).toBe(false);
  });

  it("no production source renders a glyph icon (use <Icon name=…> + a text label)", () => {
    const found: Record<string, string[]> = {};
    for (const [file, code] of Object.entries(sources)) {
      const lines = offending(file, code);
      if (lines.length > 0) found[file] = lines;
    }
    expect(found).toEqual({});
  });
});
