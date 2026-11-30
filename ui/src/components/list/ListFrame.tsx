/**
 * CS-35 S1 (35-1): one list frame for every kind (ui-ux section 2 and 8): header with
 * count (live region), optional namespace chips, optional filter/toolbar slots, and one
 * state set (loading skeleton, empty, no match, forbidden without Retry, error).
 * CS-44 (44-1): `testIdPrefix`, header `meta` / `controls`, `errorActions`, `notices`, a
 * reserved bulk slot (`selectable` / `bulk`, exported `BulkSlot`) and `bare`.
 * Text only: every string renders as text, never HTML. Tokens only, no storage.
 */
import type { ReactNode } from "react";
import Icon from "../icons/Icon";
import { listStateMessage, type ListState } from "../../lib/table/listState";

export type ListFrameProps = {
  title: string;
  /** Header count text, e.g. "12 items" or "Filtered 3 / 12". Empty = no count element. */
  count: string;
  /** Selected namespaces; `null` = cluster-scoped kind (no control, no empty slot). */
  namespaces?: readonly string[] | null;
  onNamespaces?: (next: string[]) => void;
  /** Filter bar slot (the existing FilterBar for the kind). */
  filter?: ReactNode;
  toolbar?: ReactNode;
  state: ListState;
  /** Shown for `filteredEmpty`; absent = no button. */
  onResetFilters?: () => void;
  children: ReactNode;
  /** Prefix for every frame test id. Default `list` (today's ids). ResourceTable passes `resource`. */
  testIdPrefix?: string;
  /** Header meta spans after the count (scope, freshness). Rendered as-is, in order. */
  meta?: ReactNode;
  /** Icon-button group in the header, after `filter`: Refresh, Columns, Density, then extras. */
  controls?: ReactNode;
  /** Buttons for `state.kind === "error"` (Retry, Refresh discovery, Reload). Absent = none. 403 never gets any. */
  errorActions?: ReactNode;
  /** Notice lines between the bulk slot and the body (stale, filter error/note, select-missing, extra banner). */
  notices?: ReactNode;
  /** True when the table has a checkbox column. Mounts the reserved bulk slot. */
  selectable?: boolean;
  /** Drops the root padding class when the caller's wrapper already provides it (ResourceTable). Default false. */
  bare?: boolean;
  /** The live `<BulkBar>`; absent while nothing is selected. */
  bulk?: ReactNode;
};

const SKELETON_ROWS = 8;

/**
 * Reserved strip for the bulk bar: always `min-h-8`, so idle -> selected does not move the
 * table. Idle shows a hint; never carries the `bulk-bar` test id (that is the live bar).
 */
export function BulkSlot({ children }: { children?: ReactNode }) {
  const empty = children === undefined || children === null || children === false;
  return (
    <div data-testid="bulk-slot" className="flex min-h-8 flex-col justify-center">
      {empty ? <span className="sr-only">Select rows for bulk actions</span> : children}
    </div>
  );
}

export default function ListFrame({
  title,
  count,
  namespaces = null,
  onNamespaces,
  filter,
  toolbar,
  state,
  onResetFilters,
  children,
  testIdPrefix = "list",
  meta,
  controls,
  errorActions,
  notices,
  selectable = false,
  bare = false,
  bulk,
}: ListFrameProps) {
  const p = testIdPrefix;
  const message = listStateMessage(state);
  let body: ReactNode;
  switch (state.kind) {
    case "ready":
      body = children;
      break;
    case "loading":
      body = (
        <div data-testid={`${p}-loading`} aria-busy="true" className="flex flex-col gap-2 p-3">
          <span className="sr-only">{message}</span>
          {Array.from({ length: SKELETON_ROWS }, (_, i) => (
            <div key={i} aria-hidden="true" className="h-4 rounded bg-panel2" />
          ))}
        </div>
      );
      break;
    case "forbidden":
      // 403: no Retry (retrying cannot grant access, P18).
      body = (
        <div data-testid={`${p}-forbidden`} role="alert" className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs text-err">
          {message}
        </div>
      );
      break;
    case "error":
      body = (
        <div data-testid={`${p}-error`} role="alert" className="m-3 rounded border border-err/40 bg-err/10 px-3 py-3 text-xs text-err">
          {message}
          {errorActions !== undefined && <div className="mt-3 flex justify-end gap-2">{errorActions}</div>}
        </div>
      );
      break;
    case "filteredEmpty":
      body = (
        <div
          data-testid={p === "list" ? "list-filtered-empty" : `${p}-no-match`}
          role="status"
          className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-sm text-muted"
        >
          <span>{message}</span>
          {onResetFilters !== undefined && (
            <button
              type="button"
              onClick={onResetFilters}
              className="rounded border border-border px-2 py-0.5 text-xs text-fg hover:text-accent"
            >
              Reset filters
            </button>
          )}
        </div>
      );
      break;
    case "empty":
      body = (
        <div data-testid={`${p}-empty`} role="status" className="flex flex-1 items-center justify-center p-8 text-sm text-muted">
          {message}
        </div>
      );
      break;
  }

  const hasControls = controls !== undefined && controls !== null && controls !== false;
  return (
    <section
      className={bare ? "@container flex min-h-0 min-w-0 flex-1 flex-col gap-2" : "@container flex min-h-0 min-w-0 flex-1 flex-col gap-2 p-3"}
      data-testid="list-frame"
    >
      <header className="flex flex-wrap items-center gap-2">
        <h2 data-testid={`${p}-title`} className="text-lg font-semibold text-fg">
          {title}
        </h2>
        {count !== "" && (
          <span data-testid={`${p}-count`} aria-live="polite" className="text-xs text-faint">
            {count}
          </span>
        )}
        {meta}
        {(filter !== undefined || hasControls) && (
          <div className="flex w-full min-w-0 flex-wrap items-start gap-2 @3xl:ml-auto @3xl:w-auto">
            {filter !== undefined && filter !== null && <div className="min-w-56 max-w-xl flex-1">{filter}</div>}
            {hasControls && <div className="flex items-center gap-1">{controls}</div>}
          </div>
        )}
      </header>
      {namespaces !== null && namespaces.length > 0 && (
        <div data-testid="list-namespaces" className="flex flex-wrap items-center gap-1 text-xs">
          {namespaces.map((ns) => (
            <span key={ns} className="inline-flex items-center gap-1 rounded border border-border px-2 py-0.5 text-fg">
              {ns}
              <button
                type="button"
                aria-label={`Remove namespace ${ns}`}
                onClick={() => onNamespaces?.(namespaces.filter((n) => n !== ns))}
                className="text-muted hover:text-accent"
              >
                <Icon name="close" />
              </button>
            </span>
          ))}
          <button type="button" onClick={() => onNamespaces?.([])} className="text-muted hover:text-accent">
            Clear
          </button>
        </div>
      )}
      {toolbar}
      {selectable && <BulkSlot>{bulk}</BulkSlot>}
      {notices}
      {body}
    </section>
  );
}
