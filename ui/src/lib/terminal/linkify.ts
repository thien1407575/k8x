/**
 * CS-30 30-3 — pure name linkifier over xterm buffer rows (frozen stub; the
 * red tests are `linkify.test.ts`). design.md §4 / D6. The body is a
 * placeholder: the implementer replaces it.
 */
import type { DetectedIntent_Serialize as DetectedIntent } from "../bindings";

export const LINKIFY_MAX_ROWS = 2000;
export const LINKIFY_MAX_LINKS = 500;

/** `row` is the index into `rows`; `startCol` inclusive, `endCol` exclusive (0-based). */
export type LinkRange = { row: number; startCol: number; endCol: number; name: string; namespace: string | null };

export const findLinks: (
  rows: readonly string[],
  intent: DetectedIntent,
  known: ReadonlySet<string> /* "ns/name" */,
  pinnedNamespace: string | null,
) => LinkRange[] = () => {
  throw new Error("CS-30 30-3: findLinks is not implemented");
};
