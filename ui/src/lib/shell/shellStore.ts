/**
 * Shell store (CS-18a) — pure reducer over activities, zone tab strips,
 * focus history and zone visibility (ui-shell §2.2/§3/§6.3/§13.3).
 * Frozen contract: openspec/changes/cs-18a-shell-foundation/design.md
 * §TypeScript "shellStore semantics".
 *
 * Never mutates its input; unknown ids / invalid requests are no-ops that
 * return the SAME state object (callers may rely on referential equality).
 * Not persisted here — `layout.json` (Zone A, k8x-config) lands in CS-07;
 * `layout.ts` provides the serializable snapshot.
 */
import {
  ACTIVITY_KINDS,
  SESSION_KINDS,
  ZONES,
  closeRequiresConfirm,
  dedupeKey,
  type Activity,
  type ActivityKind,
  type ZoneId,
} from "./activity";
import { POD_COLUMN_IDS, normalizeColumnState, type PodColumnState } from "../table/podColumns";

/** Max tabs per zone (ui-shell §3, §13.9). LRU-evicts unpinned, non-session tabs. */
export const MAX_TABS_PER_ZONE = 20;
/** Max focus-history entries (oldest dropped). */
export const MAX_HISTORY = 50;
/** `target` of the pods view (`workloads` activity). */
export const PODS_TARGET = "v1/pods";

export type ZoneState = {
  /** Activity ids in tab order. */
  tabs: readonly string[];
  /** Active (shown) tab of this zone, `null` when empty. */
  active: string | null;
  /** Zone shown (main is always visible). */
  visible: boolean;
};

export type ShellState = {
  activities: Readonly<Record<string, Activity>>;
  zones: Readonly<Record<ZoneId, ZoneState>>;
  focusedZone: ZoneId;
  /** Focus history (activity ids, oldest first); entries of closed ids are skipped. */
  history: readonly string[];
  /** Current position in `history`, `-1` when empty. */
  historyIndex: number;
  /** Focus recency, least recent first (LRU eviction + next active on close). */
  recency: readonly string[];
  /** Next numeric id (`a-<n>`); ids are never reused. */
  nextId: number;
  /**
   * CS-31 (31-3 stub, design §5): main-area split. ABSENT/`null` = no split.
   * The implementer makes this a required field initialised to `null`.
   */
  split?: MainSplit;
};

/** CS-31 (design §5): exactly two groups, one divider, no nesting. `ratio` is permille 200..800. */
export type MainSplit = { orientation: "horizontal" | "vertical"; ratio: number } | null;

export type OpenRequest = {
  kind: ActivityKind;
  clusterId: string;
  namespace: string;
  target: string;
  /** Default `"main"`. */
  zone?: ZoneId;
  /** Default `false`. */
  pinned?: boolean;
  /** Default `null`. */
  sessionId?: string | null;
  /**
   * CS-06b-2b: route query to store on the opened OR deduped `workloads`
   * activity (same rules as `setRoute`, applied after the open). Absent →
   * an existing activity keeps its route; a new one has none.
   */
  route?: string;
  /**
   * CS-26-4 (R-26-5): open as / replace the zone's PREVIEW tab. Default
   * `false` = today's behaviour for every existing caller. Only honoured for
   * preview-eligible kinds in `main`/`right` and when `newTab` is not true.
   */
  preview?: boolean;
};

/**
 * CS-26-4 (R-26-5, OQ-26-16): kinds that may be a preview tab. `yaml`/`diff`
 * (unsent edits) and session kinds are never eligible; tool tabs are not
 * either. Zones: `main` and `right` only.
 */
const PREVIEW_KINDS: readonly ActivityKind[] = ["overview", "workloads", "resources", "inspector"];

/** Preview eligibility of a kind+zone pair (R-26-5, OQ-26-16). */
function previewEligible(kind: ActivityKind, zone: ZoneId): boolean {
  return (zone === "main" || zone === "right") && PREVIEW_KINDS.includes(kind);
}

/** CS-26-4 (R-26-5): preview-eligible AND unpinned (never a live session). */
export function isPreviewActivity(activity: Activity): boolean {
  return (
    !activity.pinned &&
    previewEligible(activity.kind, activity.zone) &&
    !SESSION_KINDS.includes(activity.kind) &&
    !closeRequiresConfirm(activity)
  );
}

/** CS-26-4: id of the single preview tab of `main`/`right`, else `null`. */
export function previewIdOf(state: ShellState, zone: ZoneId): string | null {
  if (zone !== "main" && zone !== "right") return null;
  for (const id of state.zones[zone].tabs) {
    const activity = state.activities[id];
    if (activity !== undefined && isPreviewActivity(activity)) return id;
  }
  return null;
}

/** CS-06b-2b: longest storable activity route (= route codec `MAX_ROUTE_QUERY_LENGTH`). */
export const MAX_ACTIVITY_ROUTE_LENGTH = 8192;

export type ShellAction =
  /** Focus an existing tab with the same dedupe key, else create one (`newTab` = always create). */
  | { type: "open"; request: OpenRequest; newTab?: boolean }
  | { type: "focus"; id: string }
  | { type: "close"; id: string }
  /** Close every UNPINNED tab of `zone`, or of all zones when omitted. */
  | { type: "closeAll"; zone?: ZoneId }
  | { type: "moveTo"; id: string; zone: ZoneId }
  | { type: "togglePin"; id: string }
  | { type: "navigateBack" }
  | { type: "navigateForward" }
  /** Show/hide `bottom`/`right`; `main` is a no-op. */
  | { type: "toggleZone"; zone: ZoneId }
  /**
   * CS-15: record/clear the Rust session of a SESSION_KINDS activity (logs,
   * terminal). Unknown id, non-session kind or unchanged value → same state.
   * Never touches focus, history or recency.
   */
  | { type: "setSession"; id: string; sessionId: string | null }
  /**
   * CS-06b-2b: record the applied pods filter of a `workloads` activity as a
   * route query (the caller passes `toRouteQuery(ast)` — never raw filter
   * text). Unknown id, another kind, `route.length >`
   * {@link MAX_ACTIVITY_ROUTE_LENGTH} or an unchanged value → same state;
   * `""` → the activity WITHOUT a `route` key. Never touches focus, history,
   * recency or zones.
   */
  | { type: "setRoute"; id: string; route: string }
  /**
   * CS-06b-2c-1 (UXR-11): record the pods column state of a `workloads`
   * activity. `columns` is UNTRUSTED → `normalizeColumnState`; `null`
   * (invalid), unknown id, another kind, or a value deep-equal to the
   * stored one → same state; the empty state `{}` → the activity WITHOUT a
   * `columns` key. Never touches focus, history, recency, zones or `route`.
   */
  | { type: "setColumns"; id: string; columns: PodColumnState }
  /**
   * CS-26-4 (R-26-5, OQ-26-18): append a copy of a non-session tab right
   * after the source, pin both, focus the copy. No-op for session kinds /
   * `closeRequiresConfirm` tabs / unknown ids / a zone full of pinned tabs.
   */
  | { type: "duplicate"; id: string }
  /**
   * CS-31 (31-3 stub; semantics pinned by shellStore.split.test.ts, tasks.md
   * OQ-20..OQ-24). `adoptSeed` carries the window's `clusterId` because a seed
   * deliberately holds none (T6).
   */
  | { type: "splitMain"; orientation: "horizontal" | "vertical" }
  | { type: "unsplitMain" }
  | { type: "setSplitRatio"; ratio: number }
  | { type: "moveToGroup"; id: string; group: 0 | 1 }
  | { type: "removeForPopOut"; id: string }
  | { type: "adoptSeed"; seed: { kind: string; namespace: string; target: string }; clusterId: string };

export function initialShellState(): ShellState {
  return {
    activities: {},
    zones: {
      main: { tabs: [], active: null, visible: true },
      bottom: { tabs: [], active: null, visible: true },
      right: { tabs: [], active: null, visible: true },
    },
    focusedZone: "main",
    history: [],
    historyIndex: -1,
    recency: [],
    nextId: 1,
  };
}

// ---------------------------------------------------------------------------
// Internal helpers (design.md §"shellStore semantics"). All pure.
// ---------------------------------------------------------------------------

function isActivityKind(value: unknown): value is ActivityKind {
  return typeof value === "string" && (ACTIVITY_KINDS as readonly string[]).includes(value);
}

function isZoneId(value: unknown): value is ZoneId {
  return typeof value === "string" && (ZONES as readonly string[]).includes(value);
}

/** `recency` with `id` moved to the end (most recently focused last). */
function pushRecency(recency: readonly string[], id: string): readonly string[] {
  return [...recency.filter((x) => x !== id), id];
}

/** Shared focus step: activate the tab, show + focus its zone, bump recency. */
function focusCore(state: ShellState, id: string): ShellState {
  const activity = state.activities[id];
  if (activity === undefined) return state;
  const zone = activity.zone;
  return {
    ...state,
    zones: { ...state.zones, [zone]: { ...state.zones[zone], active: id, visible: true } },
    focusedZone: zone,
    recency: pushRecency(state.recency, id),
  };
}

/** Append `id` to history, dropping the forward branch and the oldest entries. */
function recordHistory(state: ShellState, id: string): ShellState {
  if (state.history[state.historyIndex] === id) return state;
  let history = [...state.history.slice(0, state.historyIndex + 1), id];
  let historyIndex = history.length - 1;
  const overflow = history.length - MAX_HISTORY;
  if (overflow > 0) {
    history = history.slice(overflow);
    historyIndex -= overflow;
  }
  return { ...state, history, historyIndex };
}

function withFocus(state: ShellState, id: string): ShellState {
  return recordHistory(focusCore(state, id), id);
}

/** The tab of `tabs` that appears latest in `recency` (B35), or `null`. */
function latestByRecency(recency: readonly string[], tabs: readonly string[]): string | null {
  let best: string | null = null;
  let bestRank = Number.NEGATIVE_INFINITY;
  for (const id of tabs) {
    const rank = recency.indexOf(id);
    if (rank > bestRank) {
      bestRank = rank;
      best = id;
    }
  }
  return best;
}

/** Drop `id` from its zone's tab list, re-picking that zone's active tab. */
function detach(state: ShellState, id: string, zone: ZoneId): ShellState {
  const zoneState = state.zones[zone];
  const tabs = zoneState.tabs.filter((x) => x !== id);
  const active = zoneState.active === id ? latestByRecency(state.recency, tabs) : zoneState.active;
  return { ...state, zones: { ...state.zones, [zone]: { ...zoneState, tabs, active } } };
}

/**
 * Full close primitive (B35/B36): detach + forget activity and recency entry.
 * History is kept as-is — stale ids are skipped while navigating. Records no
 * history, so a close fallback never grows the back-stack.
 */
function removeActivity(state: ShellState, id: string): ShellState {
  const activity = state.activities[id];
  if (activity === undefined) return state;
  const activities: Record<string, Activity> = { ...state.activities };
  delete activities[id];
  const detached = detach(state, id, activity.zone);
  const focusedZone =
    detached.focusedZone === activity.zone && detached.zones[activity.zone].tabs.length === 0
      ? "main"
      : detached.focusedZone;
  return {
    ...detached,
    activities,
    focusedZone,
    recency: detached.recency.filter((x) => x !== id),
  };
}

/** Least recently focused evictable tab of `zone` (B32), or `null` (B33). */
function evictableId(state: ShellState, zone: ZoneId): string | null {
  let victim: string | null = null;
  let victimRank = Number.POSITIVE_INFINITY;
  for (const id of state.zones[zone].tabs) {
    const activity = state.activities[id];
    if (activity === undefined || activity.pinned || closeRequiresConfirm(activity)) continue;
    const rank = state.recency.indexOf(id);
    if (rank < victimRank) {
      victimRank = rank;
      victim = id;
    }
  }
  return victim;
}

/** Make room in `zone` for one more tab; `null` when nothing may be evicted. */
function withRoom(state: ShellState, zone: ZoneId): ShellState | null {
  if (state.zones[zone].tabs.length < MAX_TABS_PER_ZONE) return state;
  const victim = evictableId(state, zone);
  return victim === null ? null : removeActivity(state, victim);
}

/**
 * The id of the activity an `open` request would dedupe to, or `null`
 * (invalid request or no match). Shared by `openActivity` and `openOutcome`
 * so both always agree on validity + the dedupe key.
 * CS-26-4 (R-26-5 rule 2): a `preview` open in `main` dedupes only against
 * UNPINNED tabs — a pinned tab of the same resource opens a second tab.
 * `right` keeps today's rule (dedupe against ALL tabs, pinned or not).
 */
function openDedupeId(state: ShellState, request: OpenRequest): string | null {
  const zone = request.zone ?? "main";
  if (!isActivityKind(request.kind) || !isZoneId(zone)) return null;
  if (request.clusterId === "" || request.namespace === "") return null;
  const target = typeof request.target === "string" ? request.target : "";
  const key = dedupeKey({
    kind: request.kind,
    clusterId: request.clusterId,
    namespace: request.namespace,
    target,
    zone,
  });
  const skipPinned = request.preview === true && zone === "main" && previewEligible(request.kind, zone);
  for (const id of Object.keys(state.activities)) {
    const existing = state.activities[id];
    if (existing !== undefined && dedupeKey(existing) === key) {
      if (skipPinned && existing.pinned) continue;
      return id;
    }
  }
  return null;
}

/**
 * CS-26-4 (R-26-5 rule 3): replace the zone's preview tab IN PLACE — same
 * index, new activity id, old id forgotten (activities/recency/history), new
 * id focused. The tab count never changes, so the 20-cap needs no eviction.
 */
function replacePreview(
  state: ShellState,
  request: OpenRequest,
  zone: ZoneId,
  target: string,
  previewId: string,
): ShellState {
  const zoneState = state.zones[zone];
  const id = `a-${state.nextId}`;
  const activity: Activity = {
    id,
    kind: request.kind,
    clusterId: request.clusterId,
    namespace: request.namespace,
    target,
    zone,
    pinned: false,
    sessionId: null,
  };
  const activities: Record<string, Activity> = { ...state.activities };
  delete activities[previewId];
  activities[id] = activity;
  // Forget the replaced id in the focus history too; entries after the old
  // position shift left, an emptied history resets to -1.
  const removedBefore = state.history.slice(0, state.historyIndex + 1).filter((x) => x === previewId).length;
  const history = state.history.filter((x) => x !== previewId);
  const historyIndex = history.length === 0 ? -1 : state.historyIndex - removedBefore;
  const replaced: ShellState = {
    ...state,
    activities,
    zones: {
      ...state.zones,
      [zone]: { ...zoneState, tabs: zoneState.tabs.map((t) => (t === previewId ? id : t)) },
    },
    history,
    historyIndex,
    recency: state.recency.filter((x) => x !== previewId),
    nextId: state.nextId + 1,
  };
  const focused = withFocus(replaced, id);
  return request.route === undefined ? focused : setRoute(focused, id, request.route);
}

function openActivity(state: ShellState, action: Extract<ShellAction, { type: "open" }>): ShellState {
  const request = action.request;
  const zone = request.zone ?? "main";
  if (!isActivityKind(request.kind) || !isZoneId(zone)) return state;
  if (request.clusterId === "" || request.namespace === "") return state;
  const target = typeof request.target === "string" ? request.target : "";

  if (action.newTab !== true) {
    const id = openDedupeId(state, request);
    if (id !== null) {
      // CS-06b-2b: a given route replaces the deduped tab's route; absent →
      // the existing tab keeps its route (setRoute after the focus step).
      const focused = withFocus(state, id);
      return request.route === undefined ? focused : setRoute(focused, id, request.route);
    }
  }

  // CS-26-4 (R-26-5): preview open without a dedupe hit replaces the zone's
  // preview tab in place; `newTab` always appends, ineligible kinds/zones
  // keep today's behaviour.
  const usePreview = action.newTab !== true && request.preview === true && previewEligible(request.kind, zone);
  if (usePreview) {
    const previewId = previewIdOf(state, zone);
    if (previewId !== null) return replacePreview(state, request, zone, target, previewId);
  }

  const base = withRoom(state, zone);
  if (base === null) return state;

  const id = `a-${base.nextId}`;
  const activity: Activity = {
    id,
    kind: request.kind,
    clusterId: request.clusterId,
    namespace: request.namespace,
    target,
    zone,
    pinned: request.pinned ?? false,
    sessionId: request.sessionId ?? null,
  };
  // CS-26-4 (R-26-5 rule 3): a preview append in `main` lands right AFTER
  // the active tab; every other open appends at the zone end as today.
  const baseTabs = base.zones[zone].tabs;
  const activeIndex = usePreview && zone === "main" ? baseTabs.indexOf(base.zones[zone].active ?? "") : -1;
  const insertAt = activeIndex >= 0 ? activeIndex + 1 : baseTabs.length;
  const opened = withFocus(
    {
      ...base,
      activities: { ...base.activities, [id]: activity },
      zones: {
        ...base.zones,
        [zone]: { ...base.zones[zone], tabs: [...baseTabs.slice(0, insertAt), id, ...baseTabs.slice(insertAt)] },
      },
      nextId: base.nextId + 1,
    },
    id,
  );
  // CS-06b-2b: store the route on the new tab (no-op for other kinds / oversize).
  return request.route === undefined ? opened : setRoute(opened, id, request.route);
}

/**
 * CS-26-4 (R-26-5, OQ-26-18): copy a non-session tab right after the source,
 * pin BOTH, focus the copy. The copy keeps kind/cluster/namespace/target/
 * zone/route/columns but never a `sessionId`. The source is pinned BEFORE
 * `withRoom` so the cap can never evict it; a zone full of pinned tabs
 * refuses the duplicate (same state).
 */
function duplicateTab(state: ShellState, id: string): ShellState {
  const activity = state.activities[id];
  if (activity === undefined) return state;
  if (SESSION_KINDS.includes(activity.kind) || closeRequiresConfirm(activity)) return state;
  const zone = activity.zone;
  const pinnedSource: ShellState = activity.pinned
    ? state
    : { ...state, activities: { ...state.activities, [id]: { ...activity, pinned: true } } };
  const base = withRoom(pinnedSource, zone);
  if (base === null) return state;
  const copyId = `a-${base.nextId}`;
  const copy: Activity = { ...activity, id: copyId, pinned: true, sessionId: null };
  const tabs = base.zones[zone].tabs;
  const index = tabs.indexOf(id);
  return withFocus(
    {
      ...base,
      activities: { ...base.activities, [copyId]: copy },
      zones: {
        ...base.zones,
        [zone]: { ...base.zones[zone], tabs: [...tabs.slice(0, index + 1), copyId, ...tabs.slice(index + 1)] },
      },
      nextId: base.nextId + 1,
    },
    copyId,
  );
}

function closeAllTabs(state: ShellState, zone: ZoneId | undefined): ShellState {
  if (zone !== undefined && !isZoneId(zone)) return state;
  const zones: readonly ZoneId[] = zone === undefined ? ZONES : [zone];
  const victims: string[] = [];
  for (const z of zones) {
    for (const id of state.zones[z].tabs) {
      const activity = state.activities[id];
      // Pinned tabs and live sessions survive (B37/B39, W5/W7 fallback).
      if (activity !== undefined && !activity.pinned && !closeRequiresConfirm(activity)) victims.push(id);
    }
  }
  if (victims.length === 0) return state;
  return victims.reduce(removeActivity, state);
}

function moveToZone(state: ShellState, id: string, zone: ZoneId): ShellState {
  const activity = state.activities[id];
  if (activity === undefined || activity.zone === zone || !isZoneId(zone)) return state;
  const base = withRoom(state, zone);
  if (base === null) return state;
  const detached = detach(base, id, activity.zone);
  return withFocus(
    {
      ...detached,
      activities: { ...detached.activities, [id]: { ...activity, zone } },
      zones: { ...detached.zones, [zone]: { ...detached.zones[zone], tabs: [...detached.zones[zone].tabs, id] } },
    },
    id,
  );
}

function togglePin(state: ShellState, id: string): ShellState {
  const activity = state.activities[id];
  if (activity === undefined) return state;
  return { ...state, activities: { ...state.activities, [id]: { ...activity, pinned: !activity.pinned } } };
}

function toggleZone(state: ShellState, zone: ZoneId): ShellState {
  // `main` is always visible (ui-shell §2.2).
  if (zone === "main" || !isZoneId(zone)) return state;
  const visible = !state.zones[zone].visible;
  return {
    ...state,
    zones: { ...state.zones, [zone]: { ...state.zones[zone], visible } },
    // Hiding the focused zone falls back to main; showing one never steals focus.
    focusedZone: !visible && state.focusedZone === zone ? "main" : state.focusedZone,
  };
}

/** Nearest history entry in `direction` that still exists and is not focused. */
function navigateTarget(state: ShellState, direction: -1 | 1): { id: string; index: number } | null {
  const current = focusedActivity(state)?.id;
  const matches = (index: number): boolean => {
    const id = state.history[index];
    return state.activities[id] !== undefined && id !== current;
  };
  if (direction < 0) {
    for (let j = state.historyIndex - 1; j >= 0; j -= 1) {
      if (matches(j)) return { id: state.history[j], index: j };
    }
    return null;
  }
  for (let j = state.historyIndex + 1; j < state.history.length; j += 1) {
    if (matches(j)) return { id: state.history[j], index: j };
  }
  return null;
}

function navigate(state: ShellState, direction: -1 | 1): ShellState {
  const target = navigateTarget(state, direction);
  if (target === null) return state;
  // Walking history moves focus without pushing a new entry (UXR-14).
  return { ...focusCore(state, target.id), historyIndex: target.index };
}

/** CS-15: record/clear the Rust session id; never touches focus/history/recency. */
function setSession(state: ShellState, id: string, sessionId: string | null): ShellState {
  const activity = state.activities[id];
  if (activity === undefined) return state;
  if (!SESSION_KINDS.includes(activity.kind)) return state;
  if (activity.sessionId === sessionId) return state;
  return {
    ...state,
    activities: { ...state.activities, [id]: { ...activity, sessionId } },
  };
}

/** CS-06b-2b: record/clear the tab's route query; never touches focus/history/recency/zones. */
function setRoute(state: ShellState, id: string, route: string): ShellState {
  const activity = state.activities[id];
  if (activity === undefined) return state;
  if (activity.kind !== "workloads") return state;
  if (route.length > MAX_ACTIVITY_ROUTE_LENGTH) return state;
  if (route === "") {
    if (activity.route === undefined) return state;
    const cleared: Activity = { ...activity };
    delete cleared.route;
    return { ...state, activities: { ...state.activities, [id]: cleared } };
  }
  if (activity.route === route) return state;
  return { ...state, activities: { ...state.activities, [id]: { ...activity, route } } };
}

/** Deep equality of two CANONICAL column states (`undefined` ≡ `{}`). */
function sameColumns(a: PodColumnState | undefined, b: PodColumnState): boolean {
  const ah = a?.hidden ?? [];
  const bh = b.hidden ?? [];
  if (ah.length !== bh.length) return false;
  for (let i = 0; i < ah.length; i += 1) {
    if (ah[i] !== bh[i]) return false;
  }
  const aw = a?.widths ?? {};
  const bw = b.widths ?? {};
  for (const id of POD_COLUMN_IDS) {
    if (aw[id] !== bw[id]) return false;
  }
  return true;
}

/** CS-06b-2c-1: record/clear the tab's column state; never touches focus/history/recency/zones/route. */
function setColumns(state: ShellState, id: string, columns: PodColumnState): ShellState {
  const activity = state.activities[id];
  if (activity === undefined) return state;
  if (activity.kind !== "workloads") return state;
  // UNTRUSTED input (shell action today, CS-07 settings later).
  const normalized = normalizeColumnState(columns);
  if (normalized === null) return state;
  if (sameColumns(activity.columns, normalized)) return state;
  if (Object.keys(normalized).length === 0) {
    const cleared: Activity = { ...activity };
    delete cleared.columns;
    return { ...state, activities: { ...state.activities, [id]: cleared } };
  }
  return { ...state, activities: { ...state.activities, [id]: { ...activity, columns: normalized } } };
}

export function shellReducer(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case "open":
      return openActivity(state, action);
    case "focus":
      return state.activities[action.id] === undefined ? state : withFocus(state, action.id);
    case "close":
      return removeActivity(state, action.id);
    case "closeAll":
      return closeAllTabs(state, action.zone);
    case "moveTo":
      return moveToZone(state, action.id, action.zone);
    case "togglePin":
      return togglePin(state, action.id);
    case "navigateBack":
      return navigate(state, -1);
    case "navigateForward":
      return navigate(state, 1);
    case "toggleZone":
      return toggleZone(state, action.zone);
    case "setSession":
      return setSession(state, action.id, action.sessionId);
    case "setRoute":
      return setRoute(state, action.id, action.route);
    case "setColumns":
      return setColumns(state, action.id, action.columns);
    case "duplicate":
      return duplicateTab(state, action.id);
    // CS-31 31-3 red stub: the new actions are inert until the slice lands.
    case "splitMain":
    case "unsplitMain":
    case "setSplitRatio":
    case "moveToGroup":
    case "removeForPopOut":
    case "adoptSeed":
      return state;
  }
}

/**
 * CS-31 (31-3 stub, pinned by shellStore.split.test.ts, OQ-23): tabs of one
 * `main` group in tab order. Without a split group 0 is every main tab and
 * group 1 is empty. A tab without `group` counts as group 0.
 */
export function tabsOfGroup(state: ShellState, group: 0 | 1): Activity[] {
  void state;
  void group;
  return [];
}

/**
 * CS-31 (31-3 stub, OQ-23): the tab shown by a group — the main zone's active
 * tab when it lives in that group, else the group's tab latest in `recency`,
 * `null` when the group is empty.
 */
export function activeOfGroup(state: ShellState, group: 0 | 1): Activity | null {
  void state;
  void group;
  return null;
}

/**
 * CS-06b-2c-1 (cs-06b-2b security review L4 — openspec/changes/
 * cs-06b-2c-columns-autocomplete/design.md §openOutcome — frozen; test
 * `shellStore.open.test.ts`): apply `{ type: "open", request, newTab }`
 * and report WHICH activity it opened or focused (dedupe), so a caller can
 * check the result (e.g. that a deep-link route was really stored) BEFORE
 * dispatching. `state` = exactly `shellReducer(state, { type: "open",
 * request, newTab })`; `id` = the created or deduped activity id — ALSO
 * when the open changed nothing (the deduped tab was already focused with
 * that route: same `state`, id of that tab) — and `null` only when the
 * request was rejected (invalid request, or the zone is full and nothing
 * may be evicted; `state` then is the input itself).
 */
export function openOutcome(
  state: ShellState,
  request: OpenRequest,
  newTab?: boolean,
): { state: ShellState; id: string | null } {
  const next = shellReducer(state, { type: "open", request, newTab });
  const deduped = newTab === true ? null : openDedupeId(state, request);
  if (next !== state) {
    // Created or deduped: a dedupe match in the INPUT state wins; otherwise
    // the reducer created `a-<input nextId>` (eviction never bumps nextId).
    return { state: next, id: deduped ?? `a-${state.nextId}` };
  }
  // Unchanged: a rejected request (invalid, or the zone is full) — unless it
  // deduped to the already-focused tab with that route: still that tab's id.
  return { state, id: deduped };
}

/** Activities of a zone in tab order. */
export function tabsOf(state: ShellState, zone: ZoneId): Activity[] {
  const tabs: Activity[] = [];
  for (const id of state.zones[zone].tabs) {
    const activity = state.activities[id];
    if (activity !== undefined) tabs.push(activity);
  }
  return tabs;
}

/** Active activity of a zone, or `null`. */
export function activeOf(state: ShellState, zone: ZoneId): Activity | null {
  const active = state.zones[zone].active;
  return active === null ? null : (state.activities[active] ?? null);
}

/** Active activity of the focused zone, or `null`. */
export function focusedActivity(state: ShellState): Activity | null {
  return activeOf(state, state.focusedZone);
}

export function canNavigateBack(state: ShellState): boolean {
  return navigateTarget(state, -1) !== null;
}

export function canNavigateForward(state: ShellState): boolean {
  return navigateTarget(state, 1) !== null;
}

/**
 * The single `workloads` activity that may hold the live pods subscription
 * (R5 + per-cluster watch cap): among the ACTIVE tabs of VISIBLE zones, the
 * first `workloads` activity pinned to `windowClusterId`, checking the
 * focused zone first, then main → bottom → right. `null` when none or when
 * `windowClusterId` is `null`.
 */
export function liveWorkloadsId(state: ShellState, windowClusterId: string | null): string | null {
  if (windowClusterId === null) return null;
  const order: ZoneId[] = [];
  for (const zone of [state.focusedZone, ...ZONES]) {
    if (!order.includes(zone)) order.push(zone);
  }
  for (const zone of order) {
    if (!state.zones[zone].visible) continue;
    const active = activeOf(state, zone);
    if (active !== null && active.kind === "workloads" && active.clusterId === windowClusterId) return active.id;
  }
  return null;
}
