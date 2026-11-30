/**
 * CS-44 (44-1): one empty-value glyph for every list (design.md section 5).
 * Tests: emptyGlyph.test.ts. `cellText`/`NONE_TEXT` stay kubectl-style for sort/filter.
 */
export const EMPTY_GLYPH = "—"; // U+2014

/**
 * null, undefined, "" and the kubectl placeholders `<none>` / `<unset>` (case-insensitive, trimmed)
 * render the glyph; any other text is returned unchanged. Display only: sort/filter keep `NONE_TEXT`.
 */
export function displayCell(value: string | null | undefined): string {
  if (value === null || value === undefined || value === "") return EMPTY_GLYPH;
  const probe = value.trim().toLowerCase();
  return probe === "<none>" || probe === "<unset>" ? EMPTY_GLYPH : value;
}
