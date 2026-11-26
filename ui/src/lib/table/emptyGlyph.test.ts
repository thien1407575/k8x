/**
 * CS-44 (44-1) acceptance — one empty-value glyph (design.md section 5).
 * Planner-owned, READ-ONLY for implementers. RED until 44-1 (stub throws / glyph is "").
 */
import { describe, expect, it } from "vitest";
import { EMPTY_GLYPH, displayCell } from "./emptyGlyph";
import { formatAgeShort } from "./age";
import { cellText, NONE_TEXT } from "../discovery/table";

describe("EMPTY_GLYPH / displayCell", () => {
  it("the glyph is one em dash (U+2014)", () => {
    expect(EMPTY_GLYPH).toBe("—");
  });

  it("null, undefined and empty string render the glyph; real text is untouched", () => {
    expect(displayCell(null)).toBe(EMPTY_GLYPH);
    expect(displayCell(undefined)).toBe(EMPTY_GLYPH);
    expect(displayCell("")).toBe(EMPTY_GLYPH);
    expect(displayCell("3d4h")).toBe("3d4h");
    expect(displayCell("0")).toBe("0");
  });

  it("age.ts uses the same glyph (value unchanged)", () => {
    expect(formatAgeShort(null)).toBe(EMPTY_GLYPH);
  });

  it("guard: cellText / NONE_TEXT stay kubectl-style (filter/sort use, pinned by table.test.ts)", () => {
    expect(NONE_TEXT).toBe("<none>");
    expect(cellText(null)).toBe("<none>");
  });
});
