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
import type { Activity, ActivityKind, ZoneId } from "./activity";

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
};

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
};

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
  | { type: "toggleZone"; zone: ZoneId };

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

export function shellReducer(state: ShellState, action: ShellAction): ShellState {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void action;
  return state;
}

/** Activities of a zone in tab order. */
export function tabsOf(state: ShellState, zone: ZoneId): Activity[] {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void state;
  void zone;
  return [];
}

/** Active activity of a zone, or `null`. */
export function activeOf(state: ShellState, zone: ZoneId): Activity | null {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void state;
  void zone;
  return null;
}

/** Active activity of the focused zone, or `null`. */
export function focusedActivity(state: ShellState): Activity | null {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void state;
  return null;
}

export function canNavigateBack(state: ShellState): boolean {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void state;
  return false;
}

export function canNavigateForward(state: ShellState): boolean {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void state;
  return false;
}

/**
 * The single `workloads` activity that may hold the live pods subscription
 * (R5 + per-cluster watch cap): among the ACTIVE tabs of VISIBLE zones, the
 * first `workloads` activity pinned to `windowClusterId`, checking the
 * focused zone first, then main → bottom → right. `null` when none or when
 * `windowClusterId` is `null`.
 */
export function liveWorkloadsId(state: ShellState, windowClusterId: string | null): string | null {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void state;
  void windowClusterId;
  return null;
}
