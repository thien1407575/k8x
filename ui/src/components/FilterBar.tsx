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
 */
import { useEffect, useMemo, useState, type KeyboardEvent, type Ref } from "react";
import { filterChips, parseFilter, type FilterAst, type FilterError } from "../lib/filter/parse";
import type { KubectlTarget } from "../lib/filter/kubectl";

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
};

export default function FilterBar({
  appliedText,
  onApply,
  onClear,
  serverError,
  inputRef,
}: FilterBarProps) {
  // The input is locally editable; it re-syncs when the applied filter changes
  // externally (Enter → App echoes it back, Esc → App resets to "").
  const [text, setText] = useState(appliedText);
  const [error, setError] = useState<FilterError | null>(null);

  useEffect(() => {
    setText(appliedText);
  }, [appliedText]);

  // Chips reflect the APPLIED filter (always parseable — App only sets it on a
  // successful parse or ""); defensively render none if it somehow fails.
  const chips = useMemo(() => {
    if (appliedText === "") return [];
    const parsed = parseFilter(appliedText);
    return parsed.ok ? filterChips(parsed.ast) : [];
  }, [appliedText]);

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      e.preventDefault();
      const result = parseFilter(text);
      if (result.ok) {
        setError(null);
        onApply(result.ast, text);
      } else {
        // A typo never clears the table or applies — just show the error.
        setError(result.error);
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      setText("");
      setError(null);
      onClear();
    }
  }

  const invalid = error !== null;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-1.5 rounded border border-border bg-bg2 px-2 focus-within:border-accent">
        {/* Decorative leading glyph (ui-ux §2) — the real input follows. */}
        <span aria-hidden="true" className="text-faint">
          /
        </span>
        <input
          ref={inputRef}
          data-testid="filter-input"
          type="text"
          className="mono w-full bg-transparent py-1 text-xs text-fg outline-none placeholder:text-faint"
          aria-label="Filter pods"
          aria-invalid={invalid ? "true" : undefined}
          aria-describedby={invalid ? "filter-error" : undefined}
          placeholder="Filter — text · !text · /regex/ · -l app=web · -n web · -A"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>

      {error !== null && (
        <div
          id="filter-error"
          data-testid="filter-error"
          role="alert"
          className="text-xs text-err"
        >
          ⚠ {error.message} (col {error.start + 1})
        </div>
      )}

      {serverError != null && serverError !== "" && (
        <div
          id="filter-server-error"
          data-testid="filter-server-error"
          role="alert"
          className="text-xs text-err"
        >
          ⚠ {serverError}
        </div>
      )}

      {chips.length > 0 && (
        <div aria-label="Active filters" className="flex flex-wrap gap-1">
          {chips.map((chip) => (
            <span
              key={chip.key}
              data-testid="filter-chip"
              className="inline-flex items-center gap-1 rounded-full border border-border2 bg-panel2 px-2 py-0.5 text-[11px]"
            >
              <span className="mono text-fg">{chip.label}</span>
              <span
                className={
                  chip.source === "server"
                    ? "rounded bg-info/15 px-1 text-[10px] text-info"
                    : "rounded bg-panel px-1 text-[10px] text-muted"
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
