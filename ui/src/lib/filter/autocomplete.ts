/**
 * Filter autocomplete from the CACHE ONLY (CS-06b-2c-3, UXR-4/29).
 *
 * Pure and synchronous: the sources are values the App already holds (the
 * namespace list of the titlebar picker, labels of rows already delivered).
 * Nothing here sends a request, reads storage or logs.
 *
 * Contract: openspec/changes/cs-06b-2c-3-autocomplete-views/design.md
 * §Autocomplete (D-1) — frozen; tests `autocomplete.test.ts`.
 */
import type { PodLabels } from "../bindings";
import { COLUMN_NAMES } from "./columns";
import {
  MAX_FILTER_INPUT_LENGTH,
  hasControlOrBidi,
  isValidLabelKey,
  isValidLabelValue,
  isValidNamespace,
} from "./parse";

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

/** Long flags whose value completes after `=` (design D-1: `--x=` insert). */
const VALUED_LONG_FLAGS: readonly string[] = [
  "--namespace",
  "--selector",
  "--label-columns",
  "--output",
  "--sort-by",
  "--field-selector",
];

/** Flags whose VALUE is completed when the trailing token is empty. */
const NAMESPACE_VALUE_FLAGS: readonly string[] = ["-n", "--namespace"];
const SELECTOR_VALUE_FLAGS: readonly string[] = ["-l", "--selector"];

/** Distinct, parser-valid label keys/values of the cached rows (design §Autocomplete). */
export function collectLabelSuggestions(labels: ReadonlyArray<PodLabels | undefined>): LabelSuggestions {
  const keys: string[] = [];
  const values = new Map<string, string[]>();
  const seenValues = new Map<string, Set<string>>();
  let scanned = 0;
  for (const entry of labels) {
    if (scanned >= MAX_LABEL_SCAN_ROWS) break;
    scanned += 1;
    if (entry === undefined) continue;
    for (const { key, value } of entry.items) {
      if (!isValidLabelKey(key)) continue;
      let keyValues = values.get(key);
      let keySeen = seenValues.get(key);
      if (keyValues === undefined || keySeen === undefined) {
        // First MAX_LABEL_SUGGEST_KEYS distinct valid keys seen win the cap.
        if (keys.length >= MAX_LABEL_SUGGEST_KEYS) continue;
        keys.push(key);
        keyValues = [];
        keySeen = new Set<string>();
        values.set(key, keyValues);
        seenValues.set(key, keySeen);
      }
      // Empty values are grammar-valid but never suggested (design D-1);
      // redaction/truncation markers fail isValidLabelValue.
      if (value === "" || !isValidLabelValue(value)) continue;
      if (keySeen.has(value)) continue;
      if (keySeen.size >= MAX_LABEL_SUGGEST_VALUES) continue;
      keySeen.add(value);
      keyValues.push(value);
    }
  }
  keys.sort();
  const sorted = new Map<string, readonly string[]>();
  for (const key of keys) {
    const list = values.get(key);
    if (list !== undefined) sorted.set(key, [...list].sort());
  }
  return { keys, values: sorted };
}

/** The token before the trailing one (trailing whitespace skipped), or "". */
function previousToken(text: string, tokenStart: number): string {
  const before = text.slice(0, tokenStart).replace(/\s+$/, "");
  if (before === "") return "";
  const sep = Math.max(before.lastIndexOf(" "), before.lastIndexOf("\t"));
  return before.slice(sep + 1);
}

/** Namespace candidates for the LAST comma item of `value` (design D-1). */
function namespaceSuggestions(
  value: string,
  valueStart: number,
  namespaces: readonly string[],
): Suggestion[] {
  const lastComma = value.lastIndexOf(",");
  const item = value.slice(lastComma + 1);
  const itemStart = valueStart + lastComma + 1;
  const listed = new Set(lastComma >= 0 ? value.slice(0, lastComma).split(",") : []);
  const out: Suggestion[] = [];
  for (const ns of namespaces) {
    if (out.length >= MAX_SUGGESTIONS) break;
    if (!isValidNamespace(ns)) continue;
    if (listed.has(ns) || ns === item) continue;
    if (!ns.startsWith(item)) continue;
    out.push({ kind: "namespace", label: ns, insert: ns, replaceFrom: itemStart });
  }
  return out;
}

/**
 * Label key/value candidates for the LAST comma item of a selector value.
 * Set-based / quoted / `!` / `==` fragments never complete (design D-1).
 */
function selectorSuggestions(
  value: string,
  valueStart: number,
  labels: LabelSuggestions,
): Suggestion[] {
  if (value.includes("(") || value.includes(")") || value.includes("==")) return [];
  for (let i = 0; i < value.length; i++) {
    if (value[i] === "!" && value[i + 1] !== "=") return [];
  }
  const lastComma = value.lastIndexOf(",");
  const item = value.slice(lastComma + 1);
  const itemStart = valueStart + lastComma + 1;
  const ne = item.indexOf("!=");
  const eq = item.indexOf("=");
  // `!=` before a bare `=` means the operator is `!=` (its `=` is part of it).
  const opStart = ne >= 0 && (eq < 0 || ne < eq) ? ne : eq;
  if (opStart >= 0) {
    const opLength = opStart === ne && ne >= 0 ? 2 : 1;
    const key = item.slice(0, opStart);
    const prefix = item.slice(opStart + opLength);
    const keyValues = labels.values.get(key);
    if (keyValues === undefined) return [];
    const out: Suggestion[] = [];
    for (const v of keyValues) {
      if (out.length >= MAX_SUGGESTIONS) break;
      if (!v.startsWith(prefix)) continue;
      out.push({ kind: "label-value", label: v, insert: v, replaceFrom: itemStart + opStart + opLength });
    }
    return out;
  }
  const out: Suggestion[] = [];
  for (const key of labels.keys) {
    if (out.length >= MAX_SUGGESTIONS) break;
    if (!key.startsWith(item)) continue;
    out.push({ kind: "label-key", label: key, insert: `${key}=`, replaceFrom: itemStart });
  }
  return out;
}

/** Up to {@link MAX_SUGGESTIONS} suggestions for the trailing token of `text` (design §Autocomplete rules). */
export function suggest(text: string, sources: SuggestSources): Suggestion[] {
  if (text.length > MAX_FILTER_INPUT_LENGTH) return [];
  // Only the trailing whitespace token completes (the caret is not used).
  const tokenStart = Math.max(text.lastIndexOf(" "), text.lastIndexOf("\t")) + 1;
  const token = text.slice(tokenStart);

  if (token === "") {
    const prev = previousToken(text, tokenStart);
    if (NAMESPACE_VALUE_FLAGS.includes(prev)) {
      return namespaceSuggestions("", text.length, sources.namespaces);
    }
    if (SELECTOR_VALUE_FLAGS.includes(prev) && sources.labels !== null) {
      return selectorSuggestions("", text.length, sources.labels);
    }
    return [];
  }
  // Control/bidi/quoted tokens never complete (parseFilter would reject them).
  if (hasControlOrBidi(token) || token.includes("'") || token.includes('"')) return [];

  // Inline valued long flags: `--namespace=…` / `--selector=…` complete values.
  if (token.startsWith("--namespace=")) {
    return namespaceSuggestions(token.slice("--namespace=".length), tokenStart + "--namespace=".length, sources.namespaces);
  }
  if (token.startsWith("--selector=")) {
    if (sources.labels === null) return [];
    return selectorSuggestions(token.slice("--selector=".length), tokenStart + "--selector=".length, sources.labels);
  }

  if (token.startsWith("-")) {
    // Flag names: case-sensitive prefix, the token itself excluded, list order.
    const out: Suggestion[] = [];
    for (const flag of SUGGEST_FLAGS) {
      if (out.length >= MAX_SUGGESTIONS) break;
      if (flag === token || !flag.startsWith(token)) continue;
      const insert = VALUED_LONG_FLAGS.includes(flag) ? `${flag}=` : `${flag} `;
      out.push({ kind: "flag", label: flag, insert, replaceFrom: tokenStart });
    }
    return out;
  }

  // Column-term namespace prefixes: `ns:…` / `namespace:…`.
  if (token.startsWith("ns:")) {
    return namespaceSuggestions(token.slice(3), tokenStart + 3, sources.namespaces);
  }
  if (token.startsWith("namespace:")) {
    return namespaceSuggestions(token.slice("namespace:".length), tokenStart + "namespace:".length, sources.namespaces);
  }

  const prev = previousToken(text, tokenStart);
  if (NAMESPACE_VALUE_FLAGS.includes(prev)) {
    return namespaceSuggestions(token, tokenStart, sources.namespaces);
  }
  if (SELECTOR_VALUE_FLAGS.includes(prev)) {
    if (sources.labels === null) return [];
    return selectorSuggestions(token, tokenStart, sources.labels);
  }

  // Plain lowercase word of ≥ 2 chars → column names (+ alias `ns`), in
  // COLUMN_NAMES order, inserted as `name:`.
  if (/^[a-z]{2,}$/.test(token)) {
    const out: Suggestion[] = [];
    for (const name of [...COLUMN_NAMES, "ns"]) {
      if (out.length >= MAX_SUGGESTIONS) break;
      if (!name.startsWith(token)) continue;
      out.push({ kind: "column", label: `${name}:`, insert: `${name}:`, replaceFrom: tokenStart });
    }
    return out;
  }
  return [];
}

/** `text` with `suggestion` accepted: `text.slice(0, replaceFrom) + insert`. */
export function applySuggestion(text: string, suggestion: Suggestion): string {
  return text.slice(0, suggestion.replaceFrom) + suggestion.insert;
}
