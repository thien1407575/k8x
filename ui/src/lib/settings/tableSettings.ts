/**
 * CS-35 35-7b: typed accessors for the four `table.*` settings. Pure; the only
 * place that turns raw snapshot values / typed text into validated table
 * preferences (fail closed: an invalid value falls back to the default, and the
 * bulk-delete threshold falls back to 10, never to "off").
 */
import {
  DEFAULT_SETTINGS,
  TABLE_CONFIRM_TYPE_THRESHOLD_MAX,
  TABLE_CONFIRM_TYPE_THRESHOLD_MIN,
  isConfirmTypeThreshold,
  type Settings,
} from "./settings";

export type TableSortCycle = Settings["tableSortCycle"];
export type TableHiddenRowsOnFilter = Settings["tableHiddenRowsOnFilter"];
export type TableRowMenuHover = Settings["tableRowMenuHover"];

export type TableOption<T extends string> = { value: T; label: string };

export const TABLE_SORT_CYCLE_OPTIONS: readonly TableOption<TableSortCycle>[] = [
  { value: "threeState", label: "Ascending, descending, off" },
  { value: "twoState", label: "Ascending, descending" },
];
export const TABLE_HIDDEN_ROWS_OPTIONS: readonly TableOption<TableHiddenRowsOnFilter>[] = [
  { value: "unselect", label: "Unselect them" },
  { value: "keep", label: "Keep them selected" },
];
export const TABLE_ROW_MENU_OPTIONS: readonly TableOption<TableRowMenuHover>[] = [
  { value: "hover", label: "Show on hover" },
  { value: "always", label: "Always show" },
];

export type TableSettings = {
  sortCycle: TableSortCycle;
  /** 0 = off (no typed count); otherwise 5..50. */
  confirmTypeThreshold: number;
  hiddenRowsOnFilter: TableHiddenRowsOnFilter;
  rowMenuHover: TableRowMenuHover;
};

/** Error text for an out-of-range threshold (shown inline, plain text). */
export const CONFIRM_THRESHOLD_HINT = `Enter a whole number from ${TABLE_CONFIRM_TYPE_THRESHOLD_MIN} to ${TABLE_CONFIRM_TYPE_THRESHOLD_MAX}, or use "Never ask" to turn it off`;

/** Strict parse of typed threshold text: digits only, 0 or 5..50; else `null`. */
export function parseConfirmThreshold(text: string): number | null {
  const t = text.trim();
  if (!/^[0-9]{1,3}$/.test(t)) return null;
  const n = Number(t);
  return isConfirmTypeThreshold(n) ? n : null;
}

function pick<T extends string>(options: readonly TableOption<T>[], value: unknown, fallback: T): T {
  const hit = options.find((o) => o.value === value);
  return hit === undefined ? fallback : hit.value;
}

/** Validated view of the table settings of a snapshot's values. */
export function tableSettingsOf(values: Settings): TableSettings {
  return {
    sortCycle: pick(TABLE_SORT_CYCLE_OPTIONS, values.tableSortCycle, DEFAULT_SETTINGS.tableSortCycle),
    confirmTypeThreshold: isConfirmTypeThreshold(values.tableConfirmTypeThreshold)
      ? values.tableConfirmTypeThreshold
      : DEFAULT_SETTINGS.tableConfirmTypeThreshold,
    hiddenRowsOnFilter: pick(TABLE_HIDDEN_ROWS_OPTIONS, values.tableHiddenRowsOnFilter, DEFAULT_SETTINGS.tableHiddenRowsOnFilter),
    rowMenuHover: pick(TABLE_ROW_MENU_OPTIONS, values.tableRowMenuHover, DEFAULT_SETTINGS.tableRowMenuHover),
  };
}
