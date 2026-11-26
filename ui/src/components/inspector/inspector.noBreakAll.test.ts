/**
 * CS-46 [red] — no `break-all` anywhere in the Inspector sources (spec "Text
 * wraps at word boundaries"). It breaks words mid-letter ("0 u navailable").
 * Replacement: `break-words` plus `min-w-0` on flex children, or the
 * `[overflow-wrap:anywhere]` arbitrary property for one unbroken token
 * (image, label, annotation, path, hash). Test files are excluded.
 *
 * Fails today: ~30 `break-all` occurrences across 11 files in this directory.
 */
import { describe, expect, it } from "vitest";

const sources = import.meta.glob(["./**/*.tsx", "!./**/*.test.tsx"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("inspector sources", () => {
  it("scans a plausible number of files (guards against an empty glob)", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10);
  });

  it("contain no `break-all` utility", () => {
    const hits: string[] = [];
    for (const [file, text] of Object.entries(sources)) {
      text.split("\n").forEach((line, i) => {
        if (/(^|[\s"'`:])break-all(?=[\s"'`}])/.test(line)) hits.push(`${file}:${i + 1}`);
      });
    }
    expect(hits).toEqual([]);
  });
});
