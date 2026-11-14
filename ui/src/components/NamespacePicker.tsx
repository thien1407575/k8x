/**
 * Titlebar namespace multi-select picker (CS-06b-2c-2, UXR-12 GUI half,
 * UXR-3 manual entry). Contract: openspec/changes/cs-06b-2c-2-autocomplete-
 * views/design.md §Namespace picker (frozen DOM + test ids; tests
 * `NamespacePicker.test.tsx`, `App.nspicker.test.tsx`). Names are cluster
 * data → text only. No icon, no glyph, no request: `available` is cache-only.
 *
 * Behaviour (design D-6 + design-review rulings R1–R5):
 * - R1: the popover renders INLINE (no portal), anchored under the trigger.
 * - R2: on open, focus the first option when the list is non-empty, otherwise
 *   the manual-entry input.
 * - R3: with 0 checked, Apply is `aria-disabled="true"` + native `disabled`
 *   with the title `Select at least one namespace`.
 * - R4: an empty list shows a hint above the manual-entry input.
 * - R5: option labels truncate (`min-width: 0` + ellipsis) with a `title`
 *   holding the full name; labels are text nodes only.
 * The checked set is ordered (checking order = apply order) and resets from
 * `selected` on every open. Esc inside the panel closes without applying and
 * returns focus to the trigger.
 *
 * CS-06b-2c-3 (D-4, CS-20 gate): `selected` is a prop and therefore UNTRUSTED
 * — the seeded checked set is re-validated on every open (isValidNamespace,
 * de-duplicated, first MAX_PICKER_SELECTION, order kept). Invalid seeded
 * names are never rendered as options and never reach onApply. The trigger
 * label behaviour is unchanged.
 */
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { isValidNamespace } from "../lib/filter/parse";
import {
  MAX_NAMESPACE_SOURCES,
  MAX_PICKER_SELECTION,
  NAMESPACE_LIMIT_MESSAGE,
  parseManualNamespace,
  toggleNamespace,
} from "../lib/namespaces";

export type NamespacePickerProps = {
  /** Cache-only names (`collectNamespaces`), shown at most MAX_NAMESPACE_SOURCES. */
  available: readonly string[];
  /** Initial checked set each time the panel opens (the filter's `-n`, or the pin). */
  selected: readonly string[];
  /** Apply with 1..6 names in the order they were checked. */
  onApply: (namespaces: readonly string[]) => void;
  /** Non-null → the trigger is disabled and this reason is shown as text. */
  disabledReason?: string | null;
};

/** R4: empty-list hint (design-review; no invented namespace text). */
const EMPTY_LIST_HINT = "No namespaces loaded yet — type a namespace name.";
/** R3: Apply-disabled reason shown as a title. */
const APPLY_DISABLED_TITLE = "Select at least one namespace";

/**
 * CS-06b-2c-3 (D-4): re-validate the UNTRUSTED `selected` seed — valid
 * DNS-1123 names only, de-duplicated, first MAX_PICKER_SELECTION, order kept.
 */
function seedSelection(selected: readonly string[]): string[] {
  const out: string[] = [];
  for (const ns of selected) {
    if (out.length >= MAX_PICKER_SELECTION) break;
    if (isValidNamespace(ns) && !out.includes(ns)) out.push(ns);
  }
  return out;
}

export default function NamespacePicker({
  available,
  selected,
  onApply,
  disabledReason,
}: NamespacePickerProps) {
  const disabled = disabledReason != null;
  const [open, setOpen] = useState(false);
  // Ordered checked set (checking order = apply order). Reset from the
  // RE-VALIDATED `selected` seed on every open so a dismissed panel never
  // leaks its edits into the next one (CS-06b-2c-3 D-4).
  const [checked, setChecked] = useState<readonly string[]>(() => seedSelection(selected));
  // Names typed in during THIS open, so they appear as checked options even
  // though they are not in the cache-only `available` list.
  const [manualAdded, setManualAdded] = useState<readonly string[]>([]);
  const [manualText, setManualText] = useState("");
  const [manualError, setManualError] = useState<string | null>(null);

  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const manualRef = useRef<HTMLInputElement>(null);

  // A disabled picker never stays open (e.g. the live Pods tab went away).
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  // R2: move focus into the panel on open — first enabled option, else the
  // manual-entry input. Runs after the panel is committed to the DOM.
  useEffect(() => {
    if (!open) return;
    const first = panelRef.current?.querySelector<HTMLInputElement>(
      'input[type="checkbox"]:not(:disabled)',
    );
    if (first) first.focus();
    else manualRef.current?.focus();
  }, [open]);

  // Options = available ∪ re-validated seed ∪ manually-added, de-duplicated
  // in that order, capped at MAX_NAMESPACE_SOURCES (text only — never raw
  // HTML). Invalid seeded names never render (CS-06b-2c-3 D-4).
  const seed = seedSelection(selected);
  const seen = new Set<string>();
  const optionNames: string[] = [];
  for (const ns of [...available, ...seed, ...manualAdded]) {
    if (!seen.has(ns)) {
      seen.add(ns);
      optionNames.push(ns);
    }
  }
  const options = optionNames.slice(0, MAX_NAMESPACE_SOURCES);

  const atLimit = checked.length >= MAX_PICKER_SELECTION;
  const noneChecked = checked.length === 0;

  function openPanel() {
    if (disabled) return;
    setChecked(seedSelection(selected));
    setManualAdded([]);
    setManualText("");
    setManualError(null);
    setOpen(true);
  }

  function closePanel() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onPanelKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      // Close without applying; do not let the App-level Esc handler also run.
      e.stopPropagation();
      closePanel();
    }
  }

  function onToggle(ns: string) {
    setChecked((prev) => toggleNamespace(prev, ns));
  }

  function addManual() {
    const parsed = parseManualNamespace(manualText);
    if (!parsed.ok) {
      setManualError(parsed.message);
      return;
    }
    const ns = parsed.namespace;
    if (atLimit && !checked.includes(ns)) {
      setManualError(NAMESPACE_LIMIT_MESSAGE);
      return;
    }
    setChecked((prev) => (prev.includes(ns) ? prev : [...prev, ns]));
    setManualAdded((prev) => (prev.includes(ns) ? prev : [...prev, ns]));
    setManualText("");
    setManualError(null);
  }

  function onApplyClick() {
    if (noneChecked) return;
    onApply(checked);
    setOpen(false);
    triggerRef.current?.focus();
  }

  return (
    <div className="relative inline-flex items-center gap-2">
      <button
        type="button"
        data-testid="ns-picker-trigger"
        ref={triggerRef}
        aria-expanded={open}
        disabled={disabled}
        onClick={openPanel}
        className="rounded border border-border bg-panel px-2 py-1 text-xs text-fg outline-none hover:border-border2 focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
      >
        {selected.length > 0 ? `Namespaces (${selected.length})` : "Namespaces"}
      </button>

      {disabled && (
        <span data-testid="ns-picker-reason" className="text-xs text-muted">
          {disabledReason}
        </span>
      )}

      {open && !disabled && (
        <div
          ref={panelRef}
          data-testid="ns-picker-panel"
          onKeyDown={onPanelKeyDown}
          className="absolute right-0 top-full z-30 mt-1 flex w-72 flex-col gap-2 rounded border border-border bg-panel p-2 shadow-lg"
        >
          <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
            {options.length === 0 && (
              <p className="px-1 py-0.5 text-xs text-muted">{EMPTY_LIST_HINT}</p>
            )}
            {options.map((ns) => {
              const isChecked = checked.includes(ns);
              return (
                <label
                  key={ns}
                  className="flex min-w-0 cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-xs hover:bg-panel2"
                >
                  <input
                    type="checkbox"
                    data-testid={`ns-picker-option-${ns}`}
                    checked={isChecked}
                    disabled={!isChecked && atLimit}
                    onChange={() => onToggle(ns)}
                    className="shrink-0 accent-accent"
                  />
                  {/* R5: truncate with a title holding the full name; text only. */}
                  <span className="min-w-0 truncate" title={ns}>
                    {ns}
                  </span>
                </label>
              );
            })}
          </div>

          {atLimit && (
            <div data-testid="ns-picker-limit" role="status" className="text-xs text-warn">
              {NAMESPACE_LIMIT_MESSAGE}
            </div>
          )}

          <div className="flex items-center gap-1">
            <input
              type="text"
              data-testid="ns-picker-manual"
              ref={manualRef}
              aria-label="Namespace name"
              aria-invalid={manualError !== null ? "true" : undefined}
              value={manualText}
              onChange={(e) => {
                setManualText(e.target.value);
                setManualError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addManual();
                }
              }}
              placeholder="Namespace name"
              className="min-w-0 flex-1 rounded border border-border bg-bg2 px-2 py-1 text-xs text-fg outline-none placeholder:text-faint focus:border-accent"
            />
            <button
              type="button"
              data-testid="ns-picker-add"
              onClick={addManual}
              className="shrink-0 rounded border border-border px-2 py-1 text-xs text-muted outline-none hover:border-border2 hover:text-fg focus:border-accent"
            >
              Add
            </button>
          </div>

          {manualError !== null && (
            <div data-testid="ns-picker-error" role="alert" className="text-xs text-err">
              {manualError}
            </div>
          )}

          <button
            type="button"
            data-testid="ns-picker-apply"
            disabled={noneChecked}
            aria-disabled={noneChecked ? "true" : undefined}
            title={noneChecked ? APPLY_DISABLED_TITLE : undefined}
            onClick={onApplyClick}
            className="self-end rounded border border-border bg-panel2 px-3 py-1 text-xs text-fg outline-none hover:border-border2 focus:border-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            Apply
          </button>
        </div>
      )}
    </div>
  );
}