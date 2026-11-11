/**
 * FilterBar (CS-06, UXR-4/29) — `/` filter with kubectl flags + free text.
 *
 * Contract (design.md §FilterBar — frozen test ids):
 * - `filter-input` (aria-label "Filter pods"); Enter → `parseFilter(text)`:
 *   ok → `onApply(ast, text)`; error → `filter-error` (role="alert") shows
 *   the message and `col <start+1>`, input gets `aria-invalid="true"`,
 *   `onApply` NOT called (the table is never cleared by a typo).
 * - Chips for the APPLIED filter (`appliedText` prop): one `filter-chip` per
 *   condition with its kubectl label and a `server` / `local` badge.
 * - Esc in the input → clears text + error and calls `onClear()`.
 * - `serverError` (sanitized apiserver message, never a response body) is
 *   shown under the input as `filter-server-error`.
 * Untrusted text renders as text only (ui-shell §9).
 *
 * STUB (red commit) — implementer fills in.
 */
import type { Ref } from "react";
import type { FilterAst } from "../lib/filter/parse";

export type FilterBarProps = {
  /** Text of the currently applied filter ("" = none). */
  appliedText: string;
  onApply: (ast: FilterAst, text: string) => void;
  onClear: () => void;
  serverError?: string | null;
  inputRef?: Ref<HTMLInputElement>;
};

export default function FilterBar({ appliedText, onApply, onClear, serverError, inputRef }: FilterBarProps) {
  void appliedText;
  void onApply;
  void onClear;
  void serverError;
  return <input ref={inputRef} aria-label="Filter pods" />;
}
