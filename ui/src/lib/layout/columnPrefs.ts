/**
 * CS-35 (35-3) — per-kind column prefs (visibility + order), saved in UI state
 * (localStorage), keyed by the kind's gvrKey and cluster-agnostic (ui-ux §5).
 * Columns are identified by their server-provided NAME. `visible: null` = the
 * kind's defaults. Storage failures never throw: prefs simply do not persist.
 */
export type ColumnPrefs = { visible: string[] | null; order: string[] };
export type PrefStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const EMPTY_PREFS: ColumnPrefs = { visible: null, order: [] };

const STORAGE_KEY = "k8x.ui.columns.v1";
/** Bounds so a corrupt or hostile blob cannot grow without limit. */
const MAX_KINDS = 500;
const MAX_NAMES = 64;
const MAX_NAME_LEN = 256;

function defaultStore(): PrefStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function isNames(v: unknown): v is string[] {
  return (
    Array.isArray(v) &&
    v.length <= MAX_NAMES &&
    v.every((s) => typeof s === "string" && s.length <= MAX_NAME_LEN)
  );
}

function readAll(store: PrefStore | null): Record<string, ColumnPrefs> {
  if (store === null) return {};
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const out: Record<string, ColumnPrefs> = {};
    for (const [kind, value] of Object.entries(parsed as Record<string, unknown>).slice(0, MAX_KINDS)) {
      if (typeof value !== "object" || value === null) continue;
      const { visible, order } = value as { visible?: unknown; order?: unknown };
      if (!(visible === null || isNames(visible)) || !isNames(order)) continue;
      out[kind] = { visible, order };
    }
    return out;
  } catch {
    return {};
  }
}

function writeAll(store: PrefStore | null, all: Record<string, ColumnPrefs>): void {
  if (store === null) return;
  try {
    if (Object.keys(all).length === 0) store.removeItem(STORAGE_KEY);
    else store.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Quota / denied: prefs stay in memory for this session only.
  }
}

export function loadColumnPrefs(kind: string, store: PrefStore | null = defaultStore()): ColumnPrefs {
  const found = readAll(store)[kind];
  return found === undefined ? EMPTY_PREFS : { visible: found.visible, order: found.order };
}

export function saveColumnPrefs(kind: string, prefs: ColumnPrefs, store: PrefStore | null = defaultStore()): void {
  const all = readAll(store);
  all[kind] = { visible: prefs.visible, order: prefs.order };
  writeAll(store, all);
}

export function resetColumnPrefs(kind: string, store: PrefStore | null = defaultStore()): void {
  const all = readAll(store);
  delete all[kind];
  writeAll(store, all);
}
