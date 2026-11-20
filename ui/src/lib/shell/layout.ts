/**
 * UI-side layout snapshot (CS-18a, ui-shell §2.2/§3 "Pin (D8)").
 *
 * `snapshotLayout` produces the serializable shape CS-07 will persist into
 * `layout.json` (keyed by cluster context/profile — ADR-010; the file I/O is
 * Zone A in `k8x-config`, NOT part of CS-18a). `restoreLayout` treats its
 * input as UNTRUSTED file content: it never throws, validates every field,
 * bounds every string and count, and falls back to the initial state.
 * Frozen contract: openspec/changes/cs-18a-shell-foundation/design.md.
 */
import type { WireLayout } from "../bindings";
import { ACTIVITY_KINDS, ZONES, type Activity, type ActivityKind, type ZoneId } from "./activity";
import { MAX_TABS_PER_ZONE, initialShellState, tabsOf, type ShellState } from "./shellStore";

export const LAYOUT_VERSION = 1;
/** Max chars of a restored `clusterId` / `namespace` (DNS-1123 ceiling). */
export const MAX_LAYOUT_NAME_LEN = 253;
/** Max chars of a restored `target`. */
export const MAX_LAYOUT_TARGET_LEN = 512;

export type LayoutTab = {
  kind: ActivityKind;
  clusterId: string;
  namespace: string;
  target: string;
  zone: ZoneId;
};

export type LayoutSnapshot = {
  version: typeof LAYOUT_VERSION;
  zones: Record<ZoneId, { visible: boolean }>;
  /** Pinned tabs only, zone order main → bottom, then tab order.
   *  CS-26-4 (R-26-6): right-zone (Inspector) tabs are NEVER persisted. */
  pinned: LayoutTab[];
};

export function snapshotLayout(state: ShellState): LayoutSnapshot {
  const pinned: LayoutTab[] = [];
  for (const zone of ZONES) {
    // CS-26-4 (R-26-6): Inspector pins are session-only — no right entries.
    if (zone === "right") continue;
    for (const activity of tabsOf(state, zone)) {
      // Only pinned tabs survive a restart (ui-shell §3 "Pin (D8)"); ids and
      // live session ids are runtime-only and never persisted.
      if (!activity.pinned) continue;
      pinned.push({
        kind: activity.kind,
        clusterId: activity.clusterId,
        namespace: activity.namespace,
        target: activity.target,
        zone,
      });
    }
  }
  return {
    version: LAYOUT_VERSION,
    zones: {
      main: { visible: state.zones.main.visible },
      bottom: { visible: state.zones.bottom.visible },
      right: { visible: state.zones.right.visible },
    },
    pinned,
  };
}

// --- CS-31 (31-3 red stubs; behaviour pinned by layout.context.test.ts) ------

/** UI debounce of `layoutSave` (ADR-010; design §5). */
export const LAYOUT_SAVE_DEBOUNCE_MS = 500;

/**
 * CS-31 stub: persisted projection of one window (`pinned && zone !== "right"
 * && clusterId === windowClusterId`). The implementer replaces the body.
 */
export function snapshotContextLayout(state: ShellState, windowClusterId: string): WireLayout {
  void state;
  void windowClusterId;
  return { bottomVisible: true, rightVisible: true, split: null, tabs: [] };
}

/**
 * CS-31 stub: untrusted `WireLayout` -> shell state. `windowClusterId` is an
 * additive 2nd parameter (tasks.md OQ-20): restored tabs carry no cluster.
 */
export function restoreContextLayout(raw: unknown, windowClusterId: string): ShellState {
  void raw;
  void windowClusterId;
  return initialShellState();
}

// --- untrusted-input guards (never throw, never spread the input) -----------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isActivityKind(value: unknown): value is ActivityKind {
  return typeof value === "string" && (ACTIVITY_KINDS as readonly string[]).includes(value);
}

function isZoneId(value: unknown): value is ZoneId {
  return typeof value === "string" && (ZONES as readonly string[]).includes(value);
}

/** A bounded non-empty name (`clusterId` / `namespace`), or `null`. */
function readName(value: unknown): string | null {
  return typeof value === "string" && value.length >= 1 && value.length <= MAX_LAYOUT_NAME_LEN ? value : null;
}

/** A bounded, possibly empty `target`, or `null`. */
function readTarget(value: unknown): string | null {
  return typeof value === "string" && value.length <= MAX_LAYOUT_TARGET_LEN ? value : null;
}

/** Zone visibility: a real boolean, else the visible default. */
function readVisible(value: unknown): boolean {
  return isRecord(value) && typeof value.visible === "boolean" ? value.visible : true;
}

export function restoreLayout(raw: unknown): ShellState {
  const initial = initialShellState();
  if (!isRecord(raw) || raw.version !== LAYOUT_VERSION) return initial;
  const entries = raw.pinned;
  if (!Array.isArray(entries)) return initial;

  // Fields are copied one by one: the input is file content and must never be
  // spread into state (prototype-pollution / unexpected-field guard).
  const activities: Record<string, Activity> = {};
  const tabs: Record<ZoneId, string[]> = { main: [], bottom: [], right: [] };
  const recency: string[] = [];
  let nextId = initial.nextId;

  for (const entry of entries) {
    if (!isRecord(entry)) continue;
    const kind = entry.kind;
    const zone = entry.zone;
    if (!isActivityKind(kind) || !isZoneId(zone)) continue;
    // CS-26-4 (R-26-6): right entries of an older file are dropped without
    // consuming an id — the Inspector starts empty after a restart.
    if (zone === "right") continue;
    const clusterId = readName(entry.clusterId);
    const namespace = readName(entry.namespace);
    const target = readTarget(entry.target);
    if (clusterId === null || namespace === null || target === null) continue;
    // Overflow beyond the per-zone cap is dropped without consuming an id.
    if (tabs[zone].length >= MAX_TABS_PER_ZONE) continue;

    const id = `a-${nextId}`;
    nextId += 1;
    activities[id] = { id, kind, clusterId, namespace, target, zone, pinned: true, sessionId: null };
    tabs[zone].push(id);
    recency.push(id);
  }

  const zonesRaw = isRecord(raw.zones) ? raw.zones : {};
  return {
    activities,
    zones: {
      // `main` is always visible (ui-shell §2.2).
      main: { tabs: tabs.main, active: tabs.main[0] ?? null, visible: true },
      bottom: { tabs: tabs.bottom, active: tabs.bottom[0] ?? null, visible: readVisible(zonesRaw.bottom) },
      right: { tabs: tabs.right, active: tabs.right[0] ?? null, visible: readVisible(zonesRaw.right) },
    },
    focusedZone: "main",
    history: [],
    historyIndex: -1,
    recency,
    nextId,
  };
}
