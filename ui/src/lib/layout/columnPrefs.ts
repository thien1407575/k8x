/** CS-35 (35-3): per-kind column prefs in UI state. */
export type ColumnPrefs = { visible: string[] | null; order: string[] };
export type PrefStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;
export const EMPTY_PREFS: ColumnPrefs = { visible: null, order: [] };
export function loadColumnPrefs(_kind: string, _store?: PrefStore): ColumnPrefs {
  throw new Error("cs-35: not implemented");
}
export function saveColumnPrefs(_kind: string, _prefs: ColumnPrefs, _store?: PrefStore): void {
  throw new Error("cs-35: not implemented");
}
export function resetColumnPrefs(_kind: string, _store?: PrefStore): void {
  throw new Error("cs-35: not implemented");
}
