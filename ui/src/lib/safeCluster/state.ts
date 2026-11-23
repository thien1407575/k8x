/**
 * CS-37 (37-3a): per-window safe cluster state. Fed by `safe_cluster_list`
 * and refreshed on the payload-free `safe-cluster-changed` event (design.md
 * D-4, section 3.1). The backend guard is the authority; this store only
 * drives the UI (item, locks, disabled controls). Fail closed: an invalid
 * config reads as safe for every context.
 */
import { useSyncExternalStore } from "react";
import { onSafeClusterChanged, safeClusterList } from "../api";
import type { SafeClusterList, SafeState } from "./types";

export type SafeClusterSnapshot = {
  /** Last list read from the backend; `null` until the first read succeeds. */
  list: SafeClusterList | null;
};

export type SafeClusterSource = {
  list: () => Promise<SafeClusterList>;
  onChanged: (listener: () => void) => Promise<() => void>;
};

export type SafeClusterStore = {
  getSnapshot: () => SafeClusterSnapshot;
  subscribe: (listener: () => void) => () => void;
  /** Re-read the list now; a failed read keeps the previous snapshot. */
  refresh: () => Promise<void>;
  /** Read once and follow the change event; returns the disposer. */
  start: () => () => void;
};

/** Effective state of `contextName`, or `null` when the list has no such row. */
export function safeStateFor(list: SafeClusterList | null, contextName: string | null): SafeState | null {
  if (list === null || contextName === null) return null;
  const entry = list.entries.find((candidate) => candidate.contextName === contextName);
  if (entry !== undefined) return entry.state;
  // Invalid config guards every cluster, listed or not (design D-2).
  return list.configInvalid ? { safe: true, source: { kind: "configInvalid" } } : null;
}

/** True when the UI must treat `contextName` as read-only. */
export function isContextSafe(list: SafeClusterList | null, contextName: string | null): boolean {
  return safeStateFor(list, contextName)?.safe === true;
}

export function createSafeClusterStore(source: SafeClusterSource): SafeClusterStore {
  let snapshot: SafeClusterSnapshot = { list: null };
  const listeners = new Set<() => void>();
  let generation = 0;

  const refresh = async (): Promise<void> => {
    const ticket = ++generation;
    try {
      const list = await source.list();
      // A newer read started meanwhile: its result wins.
      if (ticket !== generation) return;
      snapshot = { list };
      for (const listener of listeners) listener();
    } catch {
      // Keep the last good snapshot; the backend guard still refuses writes.
    }
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh,
    start: () => {
      let disposed = false;
      let dispose: (() => void) | null = null;
      void refresh();
      void (async () => {
        try {
          const fn = await source.onChanged(() => void refresh());
          if (disposed) fn();
          else dispose = fn;
        } catch {
          // No event stream: the list is still re-read on open and on writes.
        }
      })();
      return () => {
        disposed = true;
        dispose?.();
        dispose = null;
      };
    },
  };
}

/** The window's store, wired to the real adapter. */
export const safeClusterStore: SafeClusterStore = createSafeClusterStore({
  // Lazy: the adapter is only touched when the store reads or listens.
  list: () => safeClusterList(),
  onChanged: (listener) => onSafeClusterChanged(listener),
});

/** React binding: the current list (re-renders on change). */
export function useSafeClusterList(): SafeClusterList | null {
  return useSyncExternalStore(safeClusterStore.subscribe, () => safeClusterStore.getSnapshot().list);
}
