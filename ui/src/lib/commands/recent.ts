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
// Stubs (CS-16b [red]) — the implementer replaces every body below.
// ---------------------------------------------------------------------------

export function recentEntryOf(request: PaletteRequest, clusterId: string): RecentEntry | null {
  void request;
  void clusterId;
  return null;
}

export function recordRecent(state: RecentState, entry: RecentEntry): RecentState {
  void entry;
  return state;
}

export function togglePinned(state: RecentState, entry: RecentEntry): RecentState {
  void entry;
  return state;
}

export function recentFor(state: RecentState, clusterId: string): RecentView {
  void state;
  void clusterId;
  return { pinned: [], recent: [] };
}
