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
import type { WireLayout, WireTab } from "../bindings";
import { ACTIVITY_KINDS, ZONES, type Activity, type ActivityKind, type ZoneId } from "./activity";
import {
  MAX_TABS_PER_ZONE,
  SPLIT_RATIO_DEFAULT,
  SPLIT_RATIO_MAX,
  SPLIT_RATIO_MIN,
  initialShellState,
  isValidLayoutNamespace,
  isValidLayoutTarget,
  tabsOf,
  type MainSplit,
  type ShellState,
  type ZoneState,
} from "./shellStore";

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
      // CS-53 (design §1b): the Rust layout Kind has no `helm` — session-only.
      if (activity.kind === "helm") continue;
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
 * CS-31 (design §2.2/§5, OQ-9/OQ-20): persisted projection of one window —
 * `pinned && zone !== "right" && clusterId === windowClusterId`, main before
 * bottom in tab order. Entries carry exactly kind/namespace/target/zone/group
 * (no id, cluster, session or route — those are runtime-only). `group` is only
 * meaningful for `main` while split; everywhere else it is 0. Deterministic:
 * equal shells project deep-equal layouts (the save debounce relies on it).
 */
export function snapshotContextLayout(state: ShellState, windowClusterId: string): WireLayout {
  const tabs: WireTab[] = [];
  for (const zone of ZONES) {
    // OQ-9: right-zone (Inspector) pins are session-only — never persisted.
    if (zone === "right") continue;
    for (const activity of tabsOf(state, zone)) {
      if (!activity.pinned || activity.clusterId !== windowClusterId) continue;
      // CS-53 (design §1b): session-only, not part of the Rust layout Kind.
      if (activity.kind === "helm") continue;
      const group = zone === "main" && state.split !== null ? (activity.group ?? 0) : 0;
      tabs.push({
        kind: activity.kind,
        namespace: activity.namespace,
        target: activity.target,
        zone,
        group,
      });
    }
  }
  return {
    bottomVisible: state.zones.bottom.visible,
    rightVisible: state.zones.right.visible,
    split: state.split === null ? null : { orientation: state.split.orientation, ratio: state.split.ratio },
    tabs,
  };
}

/**
 * CS-31 (design §5, OQ-20): untrusted `WireLayout` -> shell state. Restored
 * tabs carry the window's cluster (`windowClusterId`), are pinned and inert
 * (`sessionId: null`, even for session kinds — T5), and get fresh ids. Never
 * throws and never spreads the input: every field is copied one by one and
 * validated (MED-1 grammar, per-zone cap). An empty cluster restores nothing.
 */
export function restoreContextLayout(raw: unknown, windowClusterId: string): ShellState {
  const initial = initialShellState();
  if (typeof windowClusterId !== "string" || windowClusterId === "") return initial;
  // The whole body is guarded: a hostile getter anywhere in `raw` must yield
  // the empty shell, never an exception (T1).
  try {
    if (!isRecord(raw)) return initial;
    const entries = raw.tabs;
    if (!Array.isArray(entries)) return initial;

    const split = readSplit(raw.split);
    const bottomVisible = typeof raw.bottomVisible === "boolean" ? raw.bottomVisible : true;
    const rightVisible = typeof raw.rightVisible === "boolean" ? raw.rightVisible : true;

    const activities: Record<string, Activity> = {};
    const tabs: Record<ZoneId, string[]> = { main: [], bottom: [], right: [] };
    const recency: string[] = [];
    let nextId = initial.nextId;

    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const kind = entry.kind;
      const zone = entry.zone;
      if (!isActivityKind(kind) || !isZoneId(zone)) continue;
      // OQ-9: right-zone entries are never restored (Inspector starts empty).
      if (zone === "right") continue;
      const namespace = entry.namespace;
      const target = entry.target;
      if (typeof namespace !== "string" || !isValidLayoutNamespace(namespace)) continue;
      if (typeof target !== "string" || !isValidLayoutTarget(target)) continue;
      // Per-zone overflow is dropped without consuming an id.
      if (tabs[zone].length >= MAX_TABS_PER_ZONE) continue;

      const id = `a-${nextId}`;
      nextId += 1;
      const activity: Activity = {
        id,
        kind,
        clusterId: windowClusterId,
        namespace,
        target,
        zone,
        pinned: true,
        sessionId: null,
      };
      // `group` is honoured only for `main` while split and only the value 1
      // (mirrors core: >= 2 or non-main / unsplit normalises to 0).
      if (zone === "main" && split !== null && entry.group === 1) activity.group = 1;
      activities[id] = activity;
      tabs[zone].push(id);
      recency.push(id);
    }

    return {
      activities,
      zones: {
        // `main` is always visible (ui-shell §2.2).
        main: { tabs: tabs.main, active: tabs.main[0] ?? null, visible: true },
        bottom: { tabs: tabs.bottom, active: tabs.bottom[0] ?? null, visible: bottomVisible },
        right: { tabs: tabs.right, active: tabs.right[0] ?? null, visible: rightVisible },
      },
      focusedZone: "main",
      history: [],
      historyIndex: -1,
      recency,
      nextId,
      split,
    };
  } catch {
    return initial;
  }
}

/**
 * Parse the optional split (mirrors core `parse_split`): a non-object or an
 * unknown orientation drops the split (tabs are kept); the ratio is clamped to
 * the divider bounds, defaulting to 50/50 when missing / not a finite number.
 */
function readSplit(value: unknown): MainSplit {
  if (!isRecord(value)) return null;
  const orientation = value.orientation;
  if (orientation !== "horizontal" && orientation !== "vertical") return null;
  const ratioRaw = value.ratio;
  const ratio =
    typeof ratioRaw === "number" && Number.isFinite(ratioRaw) && ratioRaw >= 0
      ? Math.min(SPLIT_RATIO_MAX, Math.max(SPLIT_RATIO_MIN, Math.round(ratioRaw)))
      : SPLIT_RATIO_DEFAULT;
  return { orientation, ratio };
}

/**
 * CS-31 G2 fix round (MED-1, DECISIONS #46): applying a `LayoutView` replaces
 * ONLY the persisted projection — every current activity that
 * `snapshotContextLayout` would not persist (unpinned, right-zone, another
 * cluster) is kept verbatim (same id, `sessionId`, route, columns), appended
 * AFTER the restored tabs of its zone. The active tab is kept when it
 * survives; history/recency of kept tabs keep their relative order. Restored
 * tabs get fresh ids past `current.nextId` (ids are never reused). The split
 * and bottom/right visibility come from the restored layout; without a split,
 * kept main tabs normalise to group 0. Pure: neither input is mutated.
 */
export function mergeRestoredLayout(current: ShellState, restored: ShellState, clusterId: string): ShellState {
  // Exactly the snapshotContextLayout whitelist — those tabs are REPLACED.
  const isPersisted = (activity: Activity): boolean =>
    activity.pinned && activity.zone !== "right" && activity.clusterId === clusterId;

  // Restored tabs get fresh ids past current.nextId: kept tabs keep their ids
  // (so history/recency/active references stay valid) and nothing collides.
  const idMap = new Map<string, string>();
  const activities: Record<string, Activity> = {};
  let nextId = current.nextId;
  for (const [oldId, activity] of Object.entries(restored.activities)) {
    const id = `a-${nextId}`;
    nextId += 1;
    idMap.set(oldId, id);
    activities[id] = { ...activity, id };
  }
  const remap = (id: string): string => idMap.get(id) ?? id;

  // Keep every current activity outside the persisted projection, verbatim.
  // CS-H3 H3-14: an unpinned, session-less twin of a restored tab is dropped —
  // the restored pinned tab wins (no duplicate next to it).
  const identity = (a: Activity): string =>
    JSON.stringify([a.zone, a.kind, a.clusterId, a.namespace, a.target]);
  const restoredIdentities = new Set(Object.values(restored.activities).map(identity));
  const kept = new Set<string>();
  for (const [id, activity] of Object.entries(current.activities)) {
    if (isPersisted(activity)) continue;
    if (!activity.pinned && activity.sessionId === null && restoredIdentities.has(identity(activity))) continue;
    kept.add(id);
    if (restored.split === null && activity.zone === "main" && activity.group === 1) {
      // Invariant: a group-1 tab only exists while split (shellStore).
      const normalised = { ...activity };
      delete normalised.group;
      activities[id] = normalised;
    } else {
      activities[id] = activity;
    }
  }

  const zones = {} as Record<ZoneId, ZoneState>;
  for (const zone of ZONES) {
    const tabs = [...restored.zones[zone].tabs.map(remap), ...current.zones[zone].tabs.filter((id) => kept.has(id))];
    const currentActive = current.zones[zone].active;
    const restoredActive = restored.zones[zone].active;
    const active =
      currentActive !== null && kept.has(currentActive)
        ? currentActive // the active tab survives → keep it
        : restoredActive !== null
          ? remap(restoredActive)
          : (tabs[0] ?? null);
    zones[zone] = { tabs, active, visible: zone === "main" ? true : restored.zones[zone].visible };
  }

  // History/recency of kept tabs keep their relative order; replaced ids are
  // dropped. The history position maps to the last kept entry at/before it
  // (-1 when none — the same shape an emptied history already uses).
  const history = current.history.filter((id) => kept.has(id));
  const keptBefore = current.history.slice(0, current.historyIndex + 1).filter((id) => kept.has(id)).length;
  const recency = [...restored.recency.map(remap), ...current.recency.filter((id) => kept.has(id))];

  return {
    activities,
    zones,
    focusedZone: current.focusedZone,
    history,
    historyIndex: keptBefore - 1,
    recency,
    nextId,
    split: restored.split,
  };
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
    split: null,
  };
}
