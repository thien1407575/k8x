/**
 * cs-ui-q3 [red] slice q3-8 acceptance: regular-weight mono (principle 5).
 * Monospace is for resource names, images, IDs and numbers and stays at normal
 * weight: a `mono` class combined with `font-medium|semibold|bold` on the same
 * line reads as heavy (confirmed sites: Inspector headings and container name,
 * object inspector name, env/config/spec names, dialog titles). The LogsView
 * level tag (`ERR`, `WRN`) is a label, not a name, and is the only exception.
 * Scope: components/**; comments are ignored. Planner-owned, READ-ONLY.
 */
import { describe, expect, it } from "vitest";

const sources = import.meta.glob(["./components/**/*.tsx", "!./**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const strip = (c: string) => c.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/.*$/gm, "$1");
const HEAVY = /(?:\bmono\b[^"`'\n]*\bfont-(?:medium|semibold|bold)\b|\bfont-(?:medium|semibold|bold)\b[^"`'\n]*\bmono\b)/;
const ALLOWED = ["./components/logs/LogsView.tsx"];

describe("regular-weight mono (q3-8)", () => {
  it("no mono text is set medium, semibold or bold (except the log level tag)", () => {
    const hits: string[] = [];
    for (const [file, code] of Object.entries(sources)) {
      if (ALLOWED.includes(file)) continue;
      strip(code)
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (HEAVY.test(line)) hits.push(`${file}:${i + 1}`);
        });
    }
    expect(hits).toEqual([]);
  });

  it("the detector catches both class orders", () => {
    expect(HEAVY.test('className="mono text-sm font-semibold"')).toBe(true);
    expect(HEAVY.test('className="font-medium mono"')).toBe(true);
    expect(HEAVY.test('className="mono text-sm"')).toBe(false);
  });
});
