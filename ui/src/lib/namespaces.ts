/**
 * Namespace helpers for the titlebar multi-select picker (CS-06b-2c-2,
 * UXR-12 GUI half, UXR-3 manual entry). Pure, no I/O: the list comes from
 * the CACHE ONLY (rows already delivered + the activities' pins) — opening
 * the picker never sends a request.
 *
 * Contract (openspec/changes/cs-06b-2c-2-autocomplete-views/design.md
 * §Namespace picker — frozen; tests `namespaces.test.ts`). The follow-up
 * autocomplete slice reuses {@link collectNamespaces} as its ns source.
 */
import { MAX_NAMESPACE_SUBSET, isValidNamespace, type FilterAst } from "./filter/parse";

/** Max unique names {@link collectNamespaces} returns. */
export const MAX_NAMESPACE_SOURCES = 200;
/** Max namespaces selectable at once (= the `-n a,b,…` cap of 2a). */
export const MAX_PICKER_SELECTION = MAX_NAMESPACE_SUBSET;
/** Fixed error texts — never echo the typed value. */
export const NAMESPACE_EMPTY_MESSAGE = "enter a namespace name";
export const NAMESPACE_INVALID_MESSAGE =
  "not a valid namespace name — use lowercase letters, digits and \"-\" (at most 63 characters)";
export const NAMESPACE_LIMIT_MESSAGE = `at most ${MAX_PICKER_SELECTION} namespaces — one watch each; uncheck one to add another`;

/**
 * Unique, valid (`isValidNamespace`) namespace names from cached rows
 * (`namespace: null` / invalid / `"*"` ignored) and activity pins (`"*"` and
 * invalid ignored), sorted ascending by code unit order, at most
 * {@link MAX_NAMESPACE_SOURCES}. Pins win the cap: every valid pin is kept
 * first, rows fill the remainder. Never throws, never mutates.
 */
export function collectNamespaces(
  rows: ReadonlyArray<{ readonly namespace: string | null }>,
  pins: readonly string[],
): string[] {
  const names = new Set<string>();
  // Pins win the cap: every valid pin is kept first, rows fill the remainder.
  // `isValidNamespace` already drops `"*"`, control chars and > 63 chars.
  for (const pin of pins) {
    if (names.size >= MAX_NAMESPACE_SOURCES) break;
    if (isValidNamespace(pin)) names.add(pin);
  }
  for (const row of rows) {
    if (names.size >= MAX_NAMESPACE_SOURCES) break;
    const ns = row.namespace;
    if (ns !== null && isValidNamespace(ns)) names.add(ns);
  }
  return [...names].sort();
}

export type ManualNamespace = { ok: true; namespace: string } | { ok: false; message: string };

/**
 * Manual entry (UXR-3: no permission to list namespaces): surrounding ASCII
 * whitespace is trimmed, then the text must satisfy `isValidNamespace`
 * (DNS-1123 label, 1..63). Blank → {@link NAMESPACE_EMPTY_MESSAGE}; anything
 * else invalid (incl. control chars, `*`, commas, > 63 chars — checked by
 * length FIRST so a huge paste is O(1)) → {@link NAMESPACE_INVALID_MESSAGE}.
 */
export function parseManualNamespace(text: string): ManualNamespace {
  const trimmed = text.trim();
  if (trimmed === "") return { ok: false, message: NAMESPACE_EMPTY_MESSAGE };
  // isValidNamespace checks the length BEFORE the pattern — a huge paste is
  // rejected in O(1) after the trim; the input is never echoed.
  if (!isValidNamespace(trimmed)) return { ok: false, message: NAMESPACE_INVALID_MESSAGE };
  return { ok: true, namespace: trimmed };
}

/**
 * Toggle `ns` in the ordered selection: present → removed; absent → appended
 * unless the selection already holds {@link MAX_PICKER_SELECTION} (then the
 * SAME reference). An invalid name → the same reference. Never mutates.
 */
export function toggleNamespace(selected: readonly string[], ns: string): readonly string[] {
  if (!isValidNamespace(ns)) return selected;
  if (selected.includes(ns)) return selected.filter((s) => s !== ns);
  if (selected.length >= MAX_PICKER_SELECTION) return selected;
  return [...selected, ns];
}

/**
 * `ast` with scope `{ kind: "namespaces", namespaces }` (everything else —
 * selectors, sort, output, labels, terms — kept), for 2..6 DISTINCT valid
 * names; otherwise `null` (the caller keeps the pin path for exactly one).
 */
export function withNamespaceScope(ast: FilterAst, namespaces: readonly string[]): FilterAst | null {
  if (namespaces.length < 2 || namespaces.length > MAX_PICKER_SELECTION) return null;
  const seen = new Set<string>();
  for (const ns of namespaces) {
    if (!isValidNamespace(ns) || seen.has(ns)) return null;
    seen.add(ns);
  }
  return { ...ast, scope: { kind: "namespaces", namespaces: [...namespaces] } };
}
