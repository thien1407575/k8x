/**
 * CS-30 30-3 — k9s aliases (frozen stub; the red tests are
 * `aliases.test.ts`). design.md §4. The table and the body are placeholders.
 */
export const K9S_ALIASES: Readonly<Record<string, string>> = {};

/** Lowercased token → canonical plural, else the token unchanged. */
export const expandAlias: (token: string) => string = () => {
  throw new Error("CS-30 30-3: expandAlias is not implemented");
};
