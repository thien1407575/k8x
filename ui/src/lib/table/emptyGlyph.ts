/**
 * CS-44 (44-1): one empty-value glyph for every list (design.md section 5).
 * Tests: emptyGlyph.test.ts. `cellText`/`NONE_TEXT` stay kubectl-style for sort/filter.
 */
export const EMPTY_GLYPH = "—"; // U+2014

/** null, undefined and "" render the glyph; any other text is returned unchanged. */
export function displayCell(value: string | null | undefined): string {
  return value === null || value === undefined || value === "" ? EMPTY_GLYPH : value;
}
