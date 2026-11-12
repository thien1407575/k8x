/**
 * Generic table state over server-side Table pages (CS-13a-1 — pure, no I/O).
 * openspec/changes/cs-13a-discovery-generic-table/design.md §UI lib (frozen;
 * tests `table.test.ts`). Consumer: CS-13a-2 `ResourceTable`.
 *
 * Contract (inputs are never mutated; every function returns new objects):
 * - `startTable(page, maxRows = UI_MAX_TABLE_ROWS)`: copies the page into a
 *   `TableState`; rows deduplicated by `rowKey` (first wins) and capped at
 *   `maxRows`. `truncated = page.truncatedRows || capped`; when capped
 *   `continueToken = null`.
 * - `appendTablePage(state, page, maxRows = UI_MAX_TABLE_ROWS)`: a page of
 *   another `clusterId`, `gvr` or `namespace` → returns `state` itself
 *   (same object). Otherwise each page row is re-mapped onto `state.columns`
 *   **by column name** (first page column with that name; missing → `null`;
 *   extra page columns dropped); rows whose `rowKey` is already present are
 *   skipped; new rows appended in page order; cap like `startTable`.
 *   `continueToken`, `remainingItemCount` come from the page (token `null`
 *   when capped); `truncated = state.truncated || page.truncatedRows ||
 *   capped`; `columns`, `resourceVersion`, `truncatedColumns` stay the
 *   state's.
 * - `shouldAutoLoad(state, threshold = LARGE_TABLE_THRESHOLD)`: true iff a
 *   `continueToken` exists, not `truncated`, and fewer than `threshold` rows
 *   are loaded (UXR-10: auto-page up to 2 000, then the view asks "Load more").
 * - `visibleColumns(columns, wide)`: indexes of columns with `priority === 0`,
 *   plus every column when `wide` (kubectl `-o wide`).
 * - `showNamespaceColumn(state)`: namespaced kind listed across all
 *   namespaces (`namespaced && namespace === null`).
 * - `rowKey(row)`: `uid` when present, else `"<namespace or ''>/<name>"`.
 * - `cellText(value)`: `null` → `NONE_TEXT` (kubectl's `<none>`), else the
 *   value unchanged (already sanitized + capped in Rust; rendered as text).
 */
import type { ResourceTablePage, TableColumn, TableRow } from "../api";

export const UI_MAX_TABLE_ROWS = 50_000;
export const LARGE_TABLE_THRESHOLD = 2000;
export const NONE_TEXT = "<none>";

export type TableState = {
  clusterId: string;
  gvr: string;
  namespaced: boolean;
  namespace: string | null;
  columns: TableColumn[];
  rows: TableRow[];
  continueToken: string | null;
  resourceVersion: string | null;
  remainingItemCount: number | null;
  truncated: boolean;
  truncatedColumns: boolean;
};

export function startTable(page: ResourceTablePage, maxRows: number = UI_MAX_TABLE_ROWS): TableState {
  const seen = new Set<string>();
  const rows: TableRow[] = [];
  let capped = false;
  for (const row of page.rows) {
    const key = rowKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    if (rows.length >= maxRows) {
      capped = true;
      break;
    }
    rows.push(row);
  }
  return {
    clusterId: page.clusterId,
    gvr: page.gvr,
    namespaced: page.namespaced,
    namespace: page.namespace,
    columns: [...page.columns],
    rows,
    continueToken: capped ? null : page.continueToken,
    resourceVersion: page.resourceVersion,
    remainingItemCount: page.remainingItemCount,
    truncated: page.truncatedRows || capped,
    truncatedColumns: page.truncatedColumns,
  };
}

export function appendTablePage(
  state: TableState,
  page: ResourceTablePage,
  maxRows: number = UI_MAX_TABLE_ROWS,
): TableState {
  if (page.clusterId !== state.clusterId || page.gvr !== state.gvr || page.namespace !== state.namespace) {
    return state;
  }
  // First page column with a given name wins; extra page columns are dropped.
  const pageColumnIndex = new Map<string, number>();
  page.columns.forEach((c, i) => {
    if (!pageColumnIndex.has(c.name)) pageColumnIndex.set(c.name, i);
  });
  const seen = new Set(state.rows.map(rowKey));
  const rows = [...state.rows];
  let capped = false;
  for (const row of page.rows) {
    const key = rowKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    if (rows.length >= maxRows) {
      capped = true;
      break;
    }
    const cells = state.columns.map((c) => {
      const i = pageColumnIndex.get(c.name);
      return i === undefined ? null : (row.cells[i] ?? null);
    });
    rows.push({ ...row, cells });
  }
  return {
    ...state,
    rows,
    continueToken: capped ? null : page.continueToken,
    remainingItemCount: page.remainingItemCount,
    truncated: state.truncated || page.truncatedRows || capped,
  };
}

export function shouldAutoLoad(state: TableState, threshold: number = LARGE_TABLE_THRESHOLD): boolean {
  return state.continueToken !== null && !state.truncated && state.rows.length < threshold;
}

export function visibleColumns(columns: readonly TableColumn[], wide: boolean): number[] {
  const out: number[] = [];
  columns.forEach((c, i) => {
    if (wide || c.priority === 0) out.push(i);
  });
  return out;
}

export function showNamespaceColumn(state: Pick<TableState, "namespaced" | "namespace">): boolean {
  return state.namespaced && state.namespace === null;
}

export function rowKey(row: Pick<TableRow, "uid" | "namespace" | "name">): string {
  return row.uid !== null ? row.uid : `${row.namespace ?? ""}/${row.name}`;
}

export function cellText(value: string | null): string {
  return value ?? NONE_TEXT;
}
