/**
 * Filter autocomplete from the CACHE ONLY (CS-06b-2c-3, UXR-4/29).
 *
 * Pure and synchronous: the sources are values the App already holds (the
 * namespace list of the titlebar picker, labels of rows already delivered).
 * Nothing here sends a request, reads storage or logs.
 *
 * Contract: openspec/changes/cs-06b-2c-3-autocomplete-views/design.md
 * §Autocomplete — frozen; tests `autocomplete.test.ts`.
 *
 * STUB (planner, [red]): bodies return empty results; the implementer fills
 * them in without changing any exported name, type or constant.
 */
import type { PodLabels } from "../bindings";

/** Max suggestions returned / shown per keystroke. */
export const MAX_SUGGESTIONS = 8;
/** Max distinct label keys kept by {@link collectLabelSuggestions}. */
export const MAX_LABEL_SUGGEST_KEYS = 50;
/** Max distinct values kept per key. */
export const MAX_LABEL_SUGGEST_VALUES = 50;
/** Max rows (entries) scanned by {@link collectLabelSuggestions}. */
export const MAX_LABEL_SCAN_ROWS = 5000;
/** Static flag vocabulary, in suggestion order (what `parseFilter` understands). */
export const SUGGEST_FLAGS: readonly string[] = [
  "-n",
  "-A",
  "-l",
  "-L",
  "-o",
  "--namespace",
  "--all-namespaces",
  "--selector",
  "--label-columns",
  "--output",
  "--show-labels",
  "--sort-by",
  "--field-selector",
];

export type SuggestionKind = "column" | "flag" | "namespace" | "label-key" | "label-value";

export type Suggestion = {
  readonly kind: SuggestionKind;
  /** Display text (a text node — never HTML). */
  readonly label: string;
  /** Replaces `text.slice(replaceFrom)` when accepted. */
  readonly insert: string;
  readonly replaceFrom: number;
};

export type LabelSuggestions = {
  /** Valid label keys, ascending, at most {@link MAX_LABEL_SUGGEST_KEYS}. */
  readonly keys: readonly string[];
  /** Valid values per key, ascending, at most {@link MAX_LABEL_SUGGEST_VALUES} each. */
  readonly values: ReadonlyMap<string, readonly string[]>;
};

export type SuggestSources = {
  /** Cache-only namespaces (`collectNamespaces`). */
  readonly namespaces: readonly string[];
  /** `null` = labels are NOT enabled (no `-L` / `--show-labels`): never suggest label keys/values. */
  readonly labels: LabelSuggestions | null;
};

/** Distinct, parser-valid label keys/values of the cached rows (design §Autocomplete). */
export function collectLabelSuggestions(_labels: ReadonlyArray<PodLabels | undefined>): LabelSuggestions {
  void _labels;
  return { keys: [], values: new Map() };
}

/** Up to {@link MAX_SUGGESTIONS} suggestions for the trailing token of `text` (design §Autocomplete rules). */
export function suggest(_text: string, _sources: SuggestSources): Suggestion[] {
  void [_text, _sources];
  return [];
}

/** `text` with `suggestion` accepted: `text.slice(0, replaceFrom) + insert`. */
export function applySuggestion(text: string, suggestion: Suggestion): string {
  return text.slice(0, suggestion.replaceFrom) + suggestion.insert;
}
