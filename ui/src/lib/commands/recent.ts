/**
 * Recent + pinned palette entries (CS-16b, ui-shell §5.1 UXR-27 "recent +
 * favorites"). Pure: no React, no IPC, no storage — the App keeps one
 * `RecentState` in memory for the session (persistence = CS-07, Zone A).
 * Frozen contract: openspec/changes/cs-16b-resource-goto/design.md §recent.ts.
 *
 * - `recentEntryOf(request, clusterId)` — only these (already validated by
 *   the registry, recorded only after `dispatch` returned ok):
 *   - `view.showWorkloads {namespace?}` → label `Pods`, detail = namespace
 *     (`all namespaces` for `*`, `current namespace` when absent);
 *   - `view.showResource {gvr, namespace?, select?}` → label = `select` ??
 *     the resource segment of `gvr`; detail = [resource segment when
 *     `select` is set, namespace (`all namespaces` for `*`)] joined by
 *     ` · ` (absent parts dropped);
 *   - `resource.openInspector {namespace, name}` → label = name, detail
 *     `pods · <namespace>`;
 *   - `workbench.switchNamespace {namespace}` → label = namespace (`All
 *     namespaces` for `*`), detail `namespace`; WITHOUT `namespace` → null;
 *   - anything else → `null`.
 *   `key` = `JSON.stringify([request.id, [[k, v]… sorted by k]])` — equal
 *   requests (same id + args, any key order) share a key. The entry keeps
 *   `request` (id + args copy) and `clusterId`.
 * - `recordRecent(state, entry)` — move-to-front by (`clusterId`, `key`),
 *   newest first, at most `RECENT_LIMIT` entries PER cluster (older entries
 *   of that cluster are dropped; other clusters untouched). Returns a new
 *   state; never mutates.
 * - `togglePinned(state, entry)` — pinned by (`clusterId`, `key`): present
 *   → removed; absent → appended (pin order = oldest first), at most
 *   `PINNED_LIMIT` per cluster (a pin beyond the limit is ignored — state
 *   returned unchanged, same object).
 * - `recentFor(state, clusterId)` — that cluster only (UXR-1: an entry of
 *   cluster A never shows — nor opens — on cluster B): `pinned` in pin
 *   order; `recent` newest first WITHOUT entries that are pinned.
 */
import type { CommandArgs } from "./schema";
import type { PaletteRequest } from "./palette";

export const RECENT_LIMIT = 8;
export const PINNED_LIMIT = 12;

export type RecentEntry = {
  clusterId: string;
  key: string;
  label: string;
  detail: string;
  request: PaletteRequest;
};

export type RecentState = { recent: readonly RecentEntry[]; pinned: readonly RecentEntry[] };

export type RecentView = { pinned: readonly RecentEntry[]; recent: readonly RecentEntry[] };

export const EMPTY_RECENT: RecentState = { recent: [], pinned: [] };

// ---------------------------------------------------------------------------
// Implementation (CS-16b).
// ---------------------------------------------------------------------------

/** String arg of a validated request (`CommandArgs` values are string|boolean). */
function argOf(args: CommandArgs, key: string): string | undefined {
  const value = args[key];
  return typeof value === "string" ? value : undefined;
}

/** Collision-free key: `[id, [[k, v]… sorted by k]]` — arg order irrelevant. */
function entryKey(request: PaletteRequest): string {
  const pairs = Object.keys(request.args)
    .sort()
    .map((k): [string, string | boolean] => [k, request.args[k]]);
  return JSON.stringify([request.id, pairs]);
}

export function recentEntryOf(request: PaletteRequest, clusterId: string): RecentEntry | null {
  let label: string;
  let detail: string;
  if (request.id === "view.showWorkloads") {
    const ns = argOf(request.args, "namespace");
    label = "Pods";
    detail = ns === undefined ? "current namespace" : ns === "*" ? "all namespaces" : ns;
  } else if (request.id === "view.showResource") {
    const gvr = argOf(request.args, "gvr");
    if (gvr === undefined) return null;
    const resource = gvr.split("/").pop() ?? gvr;
    const select = argOf(request.args, "select");
    const ns = argOf(request.args, "namespace");
    label = select ?? resource;
    const parts: string[] = [];
    if (select !== undefined) parts.push(resource);
    if (ns !== undefined) parts.push(ns === "*" ? "all namespaces" : ns);
    detail = parts.join(" · ");
  } else if (request.id === "resource.openInspector") {
    const ns = argOf(request.args, "namespace");
    const name = argOf(request.args, "name");
    if (ns === undefined || name === undefined) return null;
    label = name;
    detail = `pods · ${ns}`;
  } else if (request.id === "workbench.switchNamespace") {
    const ns = argOf(request.args, "namespace");
    if (ns === undefined) return null;
    label = ns === "*" ? "All namespaces" : ns;
    detail = "namespace";
  } else {
    return null;
  }
  return {
    clusterId,
    key: entryKey(request),
    label,
    detail,
    request: { id: request.id, args: { ...request.args } },
  };
}

export function recordRecent(state: RecentState, entry: RecentEntry): RecentState {
  const rest = state.recent.filter((e) => e.clusterId !== entry.clusterId || e.key !== entry.key);
  // Newest first; drop only the OLDEST entries of this cluster beyond the cap.
  let count = 0;
  const recent = [entry, ...rest].filter((e) => {
    if (e.clusterId !== entry.clusterId) return true;
    count += 1;
    return count <= RECENT_LIMIT;
  });
  return { recent, pinned: state.pinned };
}

export function togglePinned(state: RecentState, entry: RecentEntry): RecentState {
  const index = state.pinned.findIndex((e) => e.clusterId === entry.clusterId && e.key === entry.key);
  if (index >= 0) {
    return { recent: state.recent, pinned: state.pinned.filter((_, i) => i !== index) };
  }
  const count = state.pinned.filter((e) => e.clusterId === entry.clusterId).length;
  if (count >= PINNED_LIMIT) return state;
  return { recent: state.recent, pinned: [...state.pinned, entry] };
}

export function recentFor(state: RecentState, clusterId: string): RecentView {
  const pinned = state.pinned.filter((e) => e.clusterId === clusterId);
  const pinnedKeys = new Set(pinned.map((e) => e.key));
  const recent = state.recent.filter((e) => e.clusterId === clusterId && !pinnedKeys.has(e.key));
  return { pinned, recent };
}
