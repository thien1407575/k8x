/**
 * Title-bar namespace scope control (CS-43, design.md §4). Replaces the
 * multi-select `NamespacePicker` mount: one single choice (`All namespaces` or
 * one name) that retargets the focused namespaced list tab in place. The
 * parent computes `state` with `scopeControlState`; this component only
 * renders it and reports the choice.
 *
 * - Trigger: text button (a value display, #57 exemption) with `aria-haspopup`
 *   and `aria-expanded`. Disabled → `aria-disabled` (still focusable), `title`
 *   = reason, reason also in the DOM as `sr-only` text (q4-3).
 * - Popover: inline (no portal). Filter input focused on open, then a
 *   `role="listbox"`; focus stays on the filter and the active option is
 *   exposed through `aria-activedescendant`.
 * - Names are cluster data → text nodes only.
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "./icons/Icon";
import { filterNamespaces, type ScopeControl } from "../lib/shell/namespaceScope";
import { ALL_NAMESPACES } from "../lib/shell/activity";
import { isValidLayoutNamespace } from "../lib/shell/shellStore";

export type NamespacesStatus = "loading" | "ok" | "truncated" | "error";

export type NamespaceScopeProps = {
  state: ScopeControl;
  /** Known namespace names (loader ∪ cache). Untrusted cluster data. */
  names: readonly string[];
  namesStatus: NamespacesStatus;
  /** Called once per choice with a namespace name or `*`. */
  onChoose: (namespace: string) => void;
  /** Failure text for the `error` status row. */
  errorReason?: string;
};

const ALL_LABEL = "All namespaces";
const TRUNCATED_TEXT = "List truncated — type a name to use any namespace";
const LOADING_TEXT = "Loading namespaces…";
const TYPE_A_NAME_HINT = "Type a namespace name to use it.";

type Row = { key: string; testId: string; value: string; label: string; manual?: boolean };

export default function NamespaceScope({
  state,
  names,
  namesStatus,
  onChoose,
  errorReason,
}: NamespaceScopeProps) {
  const disabled = !state.enabled;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const baseId = useId();

  // A control that becomes disabled never stays open.
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  useEffect(() => {
    if (open) filterRef.current?.focus();
  }, [open]);

  const current = state.enabled ? (state.label === ALL_LABEL ? ALL_NAMESPACES : state.label) : null;

  const needle = query.trim();
  const rows: Row[] = [];
  if (needle === "" || ALL_LABEL.toLowerCase().includes(needle.toLowerCase())) {
    rows.push({ key: "all", testId: "ns-scope-option-all", value: ALL_NAMESPACES, label: ALL_LABEL });
  }
  for (const name of filterNamespaces(names, query)) {
    if (name === ALL_NAMESPACES) continue;
    rows.push({ key: `n/${name}`, testId: `ns-scope-option-${name}`, value: name, label: name });
  }
  if (needle !== "" && needle !== ALL_NAMESPACES && isValidLayoutNamespace(needle) && !names.includes(needle)) {
    rows.push({
      key: "manual",
      testId: "ns-scope-use",
      value: needle,
      label: `Use namespace ${needle}`,
      manual: true,
    });
  }
  const activeIndex = rows.length === 0 ? -1 : Math.min(active, rows.length - 1);

  function openPanel() {
    if (disabled) return;
    setQuery("");
    const idx = current === null ? 0 : Math.max(0, [ALL_NAMESPACES, ...names].indexOf(current));
    setActive(idx);
    setOpen(true);
  }

  function closePanel() {
    setOpen(false);
    triggerRef.current?.focus();
  }

  function choose(value: string) {
    onChoose(value);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Escape") {
      e.stopPropagation();
      closePanel();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (rows.length > 0) setActive(Math.min(activeIndex + 1, rows.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length > 0) setActive(Math.max(activeIndex - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeIndex >= 0) choose(rows[activeIndex].value);
    }
  }

  const label = state.label;
  const reason = state.enabled ? null : state.reason;

  return (
    <div className="relative inline-flex shrink-0 items-center gap-2">
      <button
        type="button"
        data-testid="ns-scope-trigger"
        ref={triggerRef}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-disabled={disabled ? "true" : undefined}
        title={reason ?? undefined}
        onClick={() => (open ? closePanel() : openPanel())}
        className={`inline-flex min-h-6 shrink-0 items-center gap-1 whitespace-nowrap rounded border border-border bg-panel px-2 py-1 text-xs text-fg outline-none hover:border-border2 focus:border-accent focus-visible:ring-1 focus-visible:ring-accent ${
          disabled ? "cursor-not-allowed opacity-60" : ""
        }`}
      >
        <span>{`Namespace · ${label}`}</span>
        <Icon name="chevron-right" className="shrink-0 rotate-90" />
      </button>

      {reason !== null && (
        <span data-testid="ns-scope-reason" className="sr-only">
          {reason}
        </span>
      )}

      {open && !disabled && (
        <div
          data-testid="ns-scope-panel"
          onKeyDown={onKeyDown}
          className="absolute right-0 top-full z-30 mt-1 flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2 rounded border border-border bg-panel p-2 shadow-lg"
        >
          <input
            type="text"
            data-testid="ns-scope-filter"
            ref={filterRef}
            aria-label="Filter namespaces"
            aria-controls={`${baseId}-list`}
            aria-activedescendant={activeIndex >= 0 ? `${baseId}-${activeIndex}` : undefined}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Filter namespaces"
            className="min-w-0 rounded border border-border bg-bg2 px-2 py-1 text-xs text-fg outline-none placeholder:text-faint focus:border-accent"
          />

          <div
            id={`${baseId}-list`}
            role="listbox"
            aria-label="Namespaces"
            className="flex max-h-60 flex-col gap-0.5 overflow-y-auto"
          >
            {rows.map((row, i) => {
              const selected = !row.manual && current === row.value;
              return (
                <div key={row.key} className="flex flex-col">
                  <div
                    id={`${baseId}-${i}`}
                    role="option"
                    aria-selected={selected}
                    data-testid={row.testId}
                    onClick={() => choose(row.value)}
                    onMouseEnter={() => setActive(i)}
                    className={`flex min-h-6 min-w-0 cursor-pointer items-center gap-2 rounded px-1 py-0.5 text-xs ${
                      i === activeIndex ? "bg-panel2" : ""
                    }`}
                  >
                    <span className="w-3 shrink-0">{selected && <Icon name="check" />}</span>
                    <span className="min-w-0 truncate" title={row.label}>
                      {row.label}
                    </span>
                  </div>
                  {row.key === "all" && <div role="separator" className="my-0.5 border-t border-border" />}
                </div>
              );
            })}
          </div>

          {namesStatus === "loading" && (
            <div data-testid="ns-scope-status" role="status" className="text-xs text-muted">
              {LOADING_TEXT}
            </div>
          )}
          {namesStatus === "error" && (
            <div data-testid="ns-scope-status" role="status" className="text-xs text-err">
              {`Can't list namespaces${errorReason ? ` — ${errorReason}` : ""}. ${TYPE_A_NAME_HINT}`}
            </div>
          )}
          {namesStatus === "truncated" && (
            <div data-testid="ns-scope-status" role="status" className="text-xs text-muted">
              {TRUNCATED_TEXT}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
