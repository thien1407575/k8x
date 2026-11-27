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
 * CS-06b-1 additions (design.md §FilterBar v2, ui-ux.md §1/§2/§4 — additive):
 * - `copy-kubectl` button at the right end of the input row, only when
 *   `kubectlTarget` is non-null; click → parse `appliedText` ("" →
 *   EMPTY_FILTER = the pinned scope; CS-06b-2c-2 D-2: a NON-empty text that
 *   fails to parse → error status, nothing copied — never a broader
 *   fallback) → `toKubectl` → `copyText` → `copy-kubectl-status`
 *   (role="status"). Builder error → status shows the builder message and
 *   `copyText` is NOT called. Never throws. Status is replaced on every
 *   click and cleared when the applied filter changes (Enter-apply / Esc).
 * - `filter-ignored` (role="status") when the APPLIED AST has `ignored`:
 *   `Ignored from pasted command: <names>` — names only, never values.
 * - Q2 approximation note: `title` ONLY on the restarts sort chip (design
 *   review ruling — no aria-label on chip spans; textContent stays frozen).
 * DOM order: input row → filter-error → filter-server-error → filter-ignored
 * → copy-kubectl-status → chip row.
 *
 * CS-06b-2c-3 additions (design.md D-2, ui-ux.md — additive, optional prop):
 * - `getSuggestionSources` present → the input is a combobox controlling an
 *   INLINE `filter-suggestions` listbox (no portal, design-review R4): ≤ 8
 *   `filter-suggestion` options (ids by INDEX, text nodes only, `title` holds
 *   the full label). The list opens on input CHANGE only (never on mount or
 *   `appliedText` re-sync), option 0 highlighted. ArrowUp/ArrowDown wrap;
 *   Tab accepts the highlighted option (never applies) and re-computes
 *   (chaining); Enter ALWAYS applies the TYPED text via parseFilter and
 *   closes the list; Esc closes the list first (text kept), a second Esc
 *   clears as before; blur closes. A polite sr-only live region announces
 *   the suggestion count (silent at 0). Absent prop → nothing changes.
 */
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type Ref } from "react";
import { FILTER_SYNTAX_HINT } from "../lib/nav/kindTitle";
import {
  EMPTY_FILTER,
  filterChips,
  parseFilter,
  type FilterAst,
  type FilterError,
} from "../lib/filter/parse";
import { toKubectl, type KubectlTarget } from "../lib/filter/kubectl";
import {
  applySuggestion,
  suggest,
  type Suggestion,
  type SuggestSources,
} from "../lib/filter/autocomplete";
import { copyText } from "../lib/clipboard";
import Icon from "./icons/Icon";
import IconButton from "./icons/IconButton";

/** Q2 approximation note (feature.md §6 — designer-defined copy, untested). */
const RESTARTS_SORT_NOTE =
  "Restarts here = total across all containers — an approximation of .status.containerStatuses[0].restartCount (exact for single-container pods)";

export type FilterBarProps = {
  /** Text of the currently applied filter ("" = none). */
  appliedText: string;
  onApply: (ast: FilterAst, text: string) => void;
  onClear: () => void;
  serverError?: string | null;
  inputRef?: Ref<HTMLInputElement>;
  /**
   * CS-06b-1: the live activity's pin. When given, a `copy-kubectl` button
   * builds `toKubectl(applied AST, kubectlTarget)` and writes it with
   * `copyText` (design.md §FilterBar v2). Omitted/null → no button.
   */
  kubectlTarget?: KubectlTarget | null;
  /** CS-13a-2: aria-label of `filter-input` (default "Filter pods"). */
  ariaLabel?: string;
  /**
   * CS-06b-2c-3: lazy cache-only sources for autocomplete (design.md D-2).
   * Called on input change only, never per render. Absent → no combobox, no
   * listbox, nothing changes for other callers.
   */
  getSuggestionSources?: () => SuggestSources;
  /** CS-44: visible placeholder (default: the filter syntax text). */
  placeholder?: string;
  /** CS-44: syntax hint exposed as the input tooltip and an sr-only description. */
  hint?: string;
};

export default function FilterBar({
  appliedText,
  onApply,
  onClear,
  serverError,
  inputRef,
  kubectlTarget,
  ariaLabel = "Filter pods",
  getSuggestionSources,
  placeholder = FILTER_SYNTAX_HINT,
  hint = FILTER_SYNTAX_HINT,
}: FilterBarProps) {
  const hintId = useId();
  // The input is locally editable; it re-syncs when the applied filter changes
  // externally (Enter → App echoes it back, Esc → App resets to "").
  const [text, setText] = useState(appliedText);
  const [error, setError] = useState<FilterError | null>(null);
  // Result of the last "Copy as kubectl" click (CS-06b-1). Replaced on every
  // click; cleared when the applied filter changes (ui-ux.md §2/§5).
  const [copyStatus, setCopyStatus] = useState<{ ok: boolean; message: string } | null>(null);
  // CS-06b-2c-3: the suggestion list is open exactly while it has candidates;
  // it is only ever populated on an input change / accept (never on mount or
  // an appliedText re-sync). `highlight` is the aria-activedescendant index.
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [highlight, setHighlight] = useState(0);
  const autocomplete = getSuggestionSources !== undefined;
  const open = suggestions.length > 0;

  useEffect(() => {
    setText(appliedText);
    setCopyStatus(null);
    setSuggestions([]);
    setHighlight(0);
  }, [appliedText]);

  // Chips/notice reflect the APPLIED filter (always parseable — App only sets
  // it on a successful parse or ""); defensively render none if it fails.
  const appliedAst = useMemo(() => {
    if (appliedText === "") return null;
    const parsed = parseFilter(appliedText);
    return parsed.ok ? parsed.ast : null;
  }, [appliedText]);
  const chips = useMemo(() => (appliedAst ? filterChips(appliedAst) : []), [appliedAst]);

  // CS-06b-2c-3: recompute from the CACHE on input change only (lazy prop).
  function onTextChange(value: string) {
    setText(value);
    if (getSuggestionSources !== undefined) {
      setSuggestions(suggest(value, getSuggestionSources()));
      setHighlight(0);
    }
  }

  // Accepting only EDITS the input (never applies); suggestions recompute so
  // completion can chain (`--na` → `--namespace=` → namespaces).
  function acceptSuggestion(s: Suggestion) {
    const next = applySuggestion(text, s);
    setText(next);
    setSuggestions(getSuggestionSources !== undefined ? suggest(next, getSuggestionSources()) : []);
    setHighlight(0);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      // Enter ALWAYS applies the TYPED text — never the highlighted option.
      setSuggestions([]);
      const result = parseFilter(text);
      if (result.ok) {
        setError(null);
        setCopyStatus(null);
        onApply(result.ast, text);
      } else {
        // A typo never clears the table or applies — just show the error.
        setError(result.error);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      if (open) {
        // First Esc closes ONLY the list (text kept, onClear not called).
        setSuggestions([]);
        return;
      }
      setText("");
      setError(null);
      setCopyStatus(null);
      onClear();
    } else if (open && e.key === "ArrowDown") {
      e.preventDefault();
      setHighlight((h) => (h + 1) % suggestions.length);
    } else if (open && e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => (h + suggestions.length - 1) % suggestions.length);
    } else if (open && e.key === "Tab") {
      e.preventDefault();
      const s = suggestions[highlight];
      if (s !== undefined) acceptSuggestion(s);
    }
    // Tab with the list closed is left to the browser (focus order unchanged).
  }

  // CS-06b-1: build the kubectl equivalent of the APPLIED filter and write it
  // to the clipboard. Pure local operation — never resubscribes, never throws;
  // an unsafe value (builder refusal) never reaches the clipboard (B57–B60).
  async function onCopyKubectl() {
    if (!kubectlTarget) return;
    // CS-06b-2c-2 (LOW-1, design.md D-2): an applied text that no longer
    // parses must NEVER fall back to EMPTY_FILTER — that would copy a BROADER
    // (scope-only) command and silently drop the user's selector. Refuse with
    // a fixed message; the value is never echoed and nothing is copied.
    if (appliedText !== "" && appliedAst === null) {
      setCopyStatus({
        ok: false,
        message: "cannot build a kubectl command — the applied filter is not valid",
      });
      return;
    }
    const built = toKubectl(appliedAst ?? EMPTY_FILTER, kubectlTarget);
    if (!built.ok) {
      setCopyStatus({ ok: false, message: built.message });
      return;
    }
    try {
      await copyText(built.command);
      const omitted =
        built.omitted.length > 0 ? ` Not included (local only): ${built.omitted.join(", ")}` : "";
      setCopyStatus({ ok: true, message: `Copied to clipboard.${omitted}` });
    } catch {
      setCopyStatus({ ok: false, message: "Copy failed — clipboard unavailable" });
    }
  }

  const invalid = error !== null;

  return (
    <div className="flex flex-col gap-1">
      <div className="relative flex items-center gap-1.5 rounded border border-border bg-bg2 px-2 focus-within:border-accent">
        {/* Decorative leading glyph (ui-ux §2) — the real input follows. */}
        <span aria-hidden="true" className="text-faint">
          /
        </span>
        <input
          ref={inputRef}
          data-testid="filter-input"
          type="text"
          className="mono w-full bg-transparent py-1 text-xs text-fg outline-none placeholder:text-faint"
          aria-label={ariaLabel}
          aria-invalid={invalid ? "true" : undefined}
          aria-describedby={invalid ? `filter-error ${hintId}` : hintId}
          title={hint}
          role={autocomplete ? "combobox" : undefined}
          aria-autocomplete={autocomplete ? "list" : undefined}
          aria-expanded={autocomplete ? (open ? "true" : "false") : undefined}
          aria-controls={autocomplete ? "filter-suggestions" : undefined}
          aria-activedescendant={autocomplete && open ? `filter-suggestion-${highlight}` : undefined}
          placeholder={placeholder}
          value={text}
          onChange={(e) => onTextChange(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => setSuggestions([])}
        />
        <span id={hintId} className="sr-only">
          {hint}
        </span>
        {kubectlTarget != null && (
          <IconButton
            icon="copy"
            label="Copy as kubectl"
            data-testid="copy-kubectl"
            onClick={() => void onCopyKubectl()}
          />
        )}
        {/* CS-06b-2c-3: inline listbox under the input row (no portal, R4);
            options are untrusted cache strings → text nodes only, ids by
            index, highlight by token background (no glyph). */}
        {open && (
          <div
            id="filter-suggestions"
            data-testid="filter-suggestions"
            role="listbox"
            aria-label="Filter suggestions"
            className="absolute left-0 right-0 top-full z-30 mt-1 flex flex-col gap-0.5 rounded border border-border bg-panel p-1 shadow-lg"
          >
            {suggestions.map((s, i) => (
              <div
                key={i}
                id={`filter-suggestion-${i}`}
                data-testid="filter-suggestion"
                role="option"
                aria-selected={i === highlight}
                title={s.label}
                className={
                  i === highlight
                    ? "mono cursor-pointer truncate rounded bg-panel2 px-2 py-1 text-xs text-fg"
                    : "mono cursor-pointer truncate rounded px-2 py-1 text-xs text-fg hover:bg-panel2/60"
                }
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => acceptSuggestion(s)}
              >
                {s.label}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* CS-06b-2c-3: polite count announcement (silent at 0); rendered
          whenever the prop is present so the first announcement is reliable. */}
      {autocomplete && (
        <div aria-live="polite" data-testid="filter-suggestion-count" className="sr-only">
          {open ? `${suggestions.length} suggestion${suggestions.length === 1 ? "" : "s"}` : ""}
        </div>
      )}

      {error !== null && (
        <div
          id="filter-error"
          data-testid="filter-error"
          role="alert"
          className="flex items-center gap-1 text-xs text-err"
        >
          <Icon name="warning" className="shrink-0" />
          <span>
            {error.message} (col {error.start + 1})
          </span>
        </div>
      )}

      {serverError != null && serverError !== "" && (
        <div
          id="filter-server-error"
          data-testid="filter-server-error"
          role="alert"
          className="flex items-center gap-1 text-xs text-err"
        >
          <Icon name="warning" className="shrink-0" />
          {serverError}
        </div>
      )}

      {appliedAst?.ignored && appliedAst.ignored.length > 0 && (
        <div
          id="filter-ignored"
          data-testid="filter-ignored"
          role="status"
          className="flex items-center gap-1 text-xs text-muted"
        >
          <Icon name="info" className="shrink-0" />
          <span>Ignored from pasted command: {appliedAst.ignored.join(", ")}</span>
        </div>
      )}

      {copyStatus !== null && (
        <div
          id="copy-kubectl-status"
          data-testid="copy-kubectl-status"
          role="status"
          className={copyStatus.ok ? "flex items-center gap-1 text-xs text-muted" : "flex items-center gap-1 text-xs text-err"}
        >
          <Icon name={copyStatus.ok ? "check" : "error"} className="shrink-0" />
          {copyStatus.message}
        </div>
      )}

      {chips.length > 0 && (
        <div aria-label="Active filters" className="flex flex-wrap gap-1">
          {chips.map((chip) => (
            <span
              key={chip.key}
              data-testid="filter-chip"
              className="inline-flex items-center gap-1 rounded-full border border-border2 bg-panel2 px-2 py-0.5 text-xs"
              title={
                chip.key === "sort" && appliedAst?.sort?.column === "restarts"
                  ? RESTARTS_SORT_NOTE
                  : undefined
              }
            >
              <span className="mono text-fg">{chip.label}</span>
              <span
                className={
                  chip.source === "server"
                    ? "rounded bg-info/15 px-1 text-2xs text-info"
                    : "rounded bg-panel px-1 text-2xs text-muted"
                }
              >
                {chip.source}
              </span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
