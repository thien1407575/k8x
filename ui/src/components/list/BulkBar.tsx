/**
 * CS-35 S8 (35-8): bulk action bar (ui-ux section 7.2). Tests: BulkBar.test.tsx.
 * Presentational + run controller over INJECTED `access` and `ops` (no IPC of its own):
 * - "N selected" (polite live region), Delete (namespaced kinds), Restart (workloads), Cordon
 *   (nodes), Clear. Never Scale, never Force delete (`bulkKindsFor`);
 * - RBAC per item via `access.get` (cached per kind/namespace): the button acts on allowed items
 *   only ("Delete 2 of 3"), denied items are listed as visible text; 0 allowed = disabled;
 * - a click opens `BulkConfirmDialog`; the typed phrase follows `bulkPhrase`;
 * - confirm runs `runBulk` (sequential prepare -> execute per item, abortable) and then shows
 *   a text-only result summary; `onDone(results)` lets the table refresh and prune.
 */
import { useEffect, useRef, useState, type ReactElement } from "react";
import type { Access } from "../../lib/bindings";
import { bulkKindsFor, bulkPhrase, runBulk, type BulkItem, type BulkItemResult, type BulkKind, type BulkOps } from "../../lib/mutation/bulk";
import type { AccessVerb, RowAccess } from "../../lib/mutation/rowAccess";
import {
  applyFilterToSelection,
  pruneToExisting,
  selectRange,
  toggleAllVisible,
  toggleKey,
  type MultiSelection,
} from "../../lib/table/multiSelect";
import BulkConfirmDialog, { bulkLabel } from "./BulkConfirmDialog";

/**
 * Opt-in bulk wiring for a table (absent prop = no checkbox column, no bar). The injected
 * `access`/`ops` are the same per-object flow a single delete uses; `threshold` and `hiddenRows`
 * come from the `table.*` settings (`tableSettingsOf`).
 */
export type BulkConfig = {
  clusterId: string;
  access: RowAccess;
  ops: BulkOps;
  threshold: number;
  hiddenRows: "unselect" | "keep";
  isProduction?: boolean;
};

/**
 * Selection state for a table (keys = stable row keys). `visibleKeys` = rows matching the
 * filter, in display order; `allKeys` = every loaded row. A row that disappears is dropped;
 * with `hiddenRows` "unselect" a row hidden by the filter is unchecked and announced in `note`.
 */
export function useBulkSelection(
  visibleKeys: readonly string[],
  allKeys: readonly string[],
  hiddenRows: "unselect" | "keep",
  /** The caller only sees the filtered list (PodsTable): a row that leaves it counts as hidden. */
  removedCountsAsHidden = false,
) {
  const [sel, setSel] = useState<MultiSelection>(() => new Set());
  const [note, setNote] = useState<string | null>(null);
  const selRef = useRef(sel);
  selRef.current = sel;
  const anchor = useRef<string | null>(null);
  const visibleRef = useRef(visibleKeys);
  visibleRef.current = visibleKeys;

  const visKey = visibleKeys.join("\u0000");
  const allKey = allKeys.join("\u0000");
  useEffect(() => {
    const prev = selRef.current;
    if (prev.size === 0) return;
    const existing = pruneToExisting(prev, allKeys);
    const next = applyFilterToSelection(existing, visibleKeys, hiddenRows);
    if (next.size === prev.size) return;
    setSel(next);
    const hidden = (removedCountsAsHidden ? prev.size : existing.size) - next.size;
    setNote(hidden > 0 ? `${hidden} hidden ${hidden === 1 ? "row" : "rows"} unselected` : null);
  }, [visKey, allKey, hiddenRows]);

  return {
    sel,
    note,
    toggle(key: string, shift: boolean): void {
      setNote(null);
      const from = anchor.current;
      const order = visibleRef.current;
      setSel((cur) => (shift ? selectRange(cur, order, from, key) : toggleKey(cur, key)));
      anchor.current = key;
    },
    toggleAll(): void {
      setNote(null);
      setSel((cur) => toggleAllVisible(cur, visibleRef.current));
    },
    clear(): void {
      setNote(null);
      setSel(new Set());
      anchor.current = null;
    },
    remove(keys: readonly string[]): void {
      setSel((cur) => new Set([...cur].filter((k) => !keys.includes(k))));
    },
  };
}

/** Header checkbox: tri-state over the FILTERED rows; its label states the scope. */
export function BulkHeaderCheckbox({
  visibleKeys,
  sel,
  onToggleAll,
}: {
  visibleKeys: readonly string[];
  sel: MultiSelection;
  onToggleAll: () => void;
}): ReactElement {
  const count = visibleKeys.filter((k) => sel.has(k)).length;
  const all = visibleKeys.length > 0 && count === visibleKeys.length;
  return (
    <input
      type="checkbox"
      data-testid="bulk-select-all"
      aria-label={`Select all ${visibleKeys.length} filtered ${visibleKeys.length === 1 ? "row" : "rows"}`}
      checked={all}
      ref={(el) => {
        if (el) el.indeterminate = count > 0 && !all;
      }}
      onChange={onToggleAll}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

/** Row checkbox: toggles on click (Shift+click = range); never opens the row. */
export function BulkRowCheckbox({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: (shift: boolean) => void;
}): ReactElement {
  return (
    <input
      type="checkbox"
      data-testid="bulk-select-row"
      aria-label={`Select ${label}`}
      checked={checked}
      onChange={() => {}}
      onClick={(e) => {
        e.stopPropagation();
        onToggle(e.shiftKey);
      }}
    />
  );
}

export type BulkBarProps = {
  clusterId: string;
  items: readonly BulkItem[];
  access: RowAccess;
  ops: BulkOps;
  /** `table.confirmTypeThreshold`; 0 = off for the count trigger. */
  threshold: number;
  isProduction?: boolean;
  onClear: () => void;
  onDone?: (results: BulkItemResult[]) => void;
};

const VERB: Record<BulkKind, string> = { delete: "Delete", restart: "Restart", cordon: "Cordon" };
const PROGRESS: Record<BulkKind, string> = { delete: "Deleting", restart: "Restarting", cordon: "Cordoning" };
const ACCESS_VERB: Record<BulkKind, AccessVerb> = { delete: "delete", restart: "restart", cordon: "cordon" };
const MAX_DENIED_NAMES = 3;

export default function BulkBar({
  clusterId,
  items,
  access,
  ops,
  threshold,
  isProduction = false,
  onClear,
  onDone,
}: BulkBarProps): ReactElement {
  const kinds = bulkKindsFor(items.map((i) => i.target));
  const kindsKey = kinds.join(",");
  const itemsKey = items.map((i) => i.key).join("\u0000");

  // denied keys per kind; an item without an answer yet (or "unknown") counts as allowed.
  const [denied, setDenied] = useState<Partial<Record<BulkKind, ReadonlySet<string>>>>({});
  useEffect(() => {
    let live = true;
    for (const kind of kindsKey.split(",").filter(Boolean) as BulkKind[]) {
      void Promise.all(
        items.map(async (i): Promise<[string, Access]> => [i.key, await access.get(clusterId, ACCESS_VERB[kind], i.target)]),
      ).then((answers) => {
        if (!live) return;
        const keys = new Set(answers.filter(([, a]) => a === "denied").map(([k]) => k));
        setDenied((prev) => ({ ...prev, [kind]: keys }));
      });
    }
    return () => {
      live = false;
    };
  }, [access, clusterId, kindsKey, itemsKey]);

  const allowedOf = (kind: BulkKind): BulkItem[] => {
    const d = denied[kind];
    return d === undefined ? [...items] : items.filter((i) => !d.has(i.key));
  };

  const [pending, setPending] = useState<BulkKind | null>(null);
  const [running, setRunning] = useState<{ kind: BulkKind; done: number; total: number } | null>(null);
  const [results, setResults] = useState<{ kind: BulkKind; list: BulkItemResult[] } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const closeDialog = (): void => {
    setPending(null);
    triggerRef.current?.focus();
  };

  const confirm = async (kind: BulkKind): Promise<void> => {
    const run = allowedOf(kind);
    setPending(null);
    setResults(null);
    setRunning({ kind, done: 0, total: run.length });
    const ac = new AbortController();
    abortRef.current = ac;
    const list = await runBulk({
      clusterId,
      kind,
      items: run,
      ops,
      signal: ac.signal,
      onProgress: (done, total) => setRunning({ kind, done, total }),
    });
    abortRef.current = null;
    setRunning(null);
    setResults({ kind, list });
    onDone?.(list);
  };

  const labelOf = new Map(items.map((i) => [i.key, bulkLabel(i)]));
  const deniedLines = kinds.flatMap((kind) => {
    const d = denied[kind];
    if (d === undefined || d.size === 0) return [];
    const names = items.filter((i) => d.has(i.key)).map(bulkLabel);
    const shown = names.slice(0, MAX_DENIED_NAMES).join(", ");
    const more = names.length > MAX_DENIED_NAMES ? ` and ${names.length - MAX_DENIED_NAMES} more` : "";
    return [`${VERB[kind]}: ${names.length} not allowed: ${shown}${more} (RBAC)`];
  });

  const pendingItems = pending === null ? [] : allowedOf(pending);

  return (
    <>
    <div data-testid="bulk-bar" role="toolbar" aria-label="Bulk actions" className="flex h-8 items-center gap-2 overflow-hidden border-l-2 border-accent bg-panel2 px-2 text-xs">
      <span data-testid="bulk-count" role="status" aria-live="polite" className="font-medium text-fg">
        {`${items.length} selected`}
      </span>
      {kinds.map((kind) => {
        const allowed = allowedOf(kind).length;
        const off = allowed === 0 || running !== null;
        const partial = allowed !== items.length;
        const label =
          kind === "delete" || partial
            ? `${VERB[kind]} ${partial ? `${allowed} of ${items.length}` : items.length}`
            : VERB[kind];
        return (
          <button
            key={kind}
            type="button"
            data-testid={`bulk-${kind}`}
            aria-disabled={off ? "true" : "false"}
            onClick={(e) => {
              if (off) return;
              triggerRef.current = e.currentTarget;
              setPending(kind);
            }}
            className={`rounded border border-border px-2 py-0.5 hover:text-accent ${kind === "delete" ? "text-err" : "text-fg"} ${off ? "opacity-50" : ""}`}
          >
            {label}
          </button>
        );
      })}
      <button
        type="button"
        data-testid="bulk-clear"
        onClick={onClear}
        className="rounded border border-border px-2 py-0.5 text-muted hover:text-accent"
      >
        Clear
      </button>
      {running !== null && (
        <span data-testid="bulk-progress" role="status" className="truncate text-muted">
          {`${PROGRESS[running.kind]} ${running.done} of ${running.total}`}
          <button
            type="button"
            data-testid="bulk-abort"
            onClick={() => abortRef.current?.abort()}
            className="ml-2 rounded border border-border px-2 py-0.5 hover:text-accent"
          >
            Stop
          </button>
        </span>
      )}
      {pending !== null && (
        <BulkConfirmDialog
          kind={pending}
          items={pendingItems}
          phrase={bulkPhrase(pending, pendingItems.length, threshold, isProduction)}
          onCancel={closeDialog}
          onConfirm={() => void confirm(pending)}
        />
      )}
    </div>
    {/* CS-44: notices sit under the h-8 bar row (inside the bulk slot), never in it. */}
    {deniedLines.length > 0 && (
      <div data-testid="bulk-denied" className="text-xs text-warn">
        {deniedLines.map((l) => (
          <div key={l}>{l}</div>
        ))}
      </div>
    )}
    {results !== null && (
      <div data-testid="bulk-result" role="status" className="text-xs text-muted">
        <div>
          {`${VERB[results.kind]}: ${results.list.filter((r) => r.status === "done").length} done, ${results.list.filter((r) => r.status === "failed").length} failed, ${results.list.filter((r) => r.status === "skipped").length} skipped`}
        </div>
        {results.list.flatMap((r) =>
          r.status === "failed"
            ? [
                <div key={r.key} className="text-err">
                  {`${labelOf.get(r.key) ?? r.key}: ${r.message}`}
                </div>,
              ]
            : [],
        )}
      </div>
    )}
    </>
  );
}
