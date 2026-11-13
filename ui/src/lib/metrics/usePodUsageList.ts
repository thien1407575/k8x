/**
 * `usePodUsageList` (CS-17 Step B) — polls `podUsageList` for the pods table.
 *
 * Contract (openspec/changes/cs-17-pod-metrics/design.md §"Bước B" —
 * frozen; test `usePodUsageList.test.tsx`):
 * - `args === null` → idle: no call, `view = IDLE_USAGE_VIEW`.
 * - One `RefreshGate` per scope (`usageScopeKey(args)`): on mount / scope
 *   change the previous gate is disposed, the view resets to
 *   `IDLE_USAGE_VIEW` and ONE load starts immediately (`tryStart(false)`).
 * - Auto refresh: a tick every `USAGE_TICK_MS` calls `gate.tryStart(false)`
 *   (so a new load starts at most every `USAGE_REFRESH_FLOOR_MS` = 15 s,
 *   measured from the previous start) — ONLY while
 *   `document.visibilityState !== "hidden"`. Hidden → no auto load; on
 *   `visibilitychange` back to visible the next tick may load.
 * - Manual refresh: every change of `refreshToken` after mount calls
 *   `gate.tryStart(true)` (≥ `MANUAL_REFRESH_MIN_MS` = 1 s since the
 *   previous start; while a load is in flight it is DROPPED — never queued,
 *   never a second concurrent call). Works while the document is hidden.
 * - At most one `load` in flight per hook instance.
 * - Result of the current scope: `state = list.state`, `index =
 *   indexUsage(list)`, `receivedAt = Date.now()`, `truncated`, `itemCount =
 *   list.items.length`; `everAvailable` latches `true` once a result with
 *   `state.state === "available"` arrived for this scope (reset on scope
 *   change).
 * - Rejection (`IpcError`): `state = { state: "unavailable", reason:
 *   "error", hint: USAGE_LIST_ERROR_HINT }`, `index` empty, `itemCount` 0,
 *   `truncated` false, `receivedAt = Date.now()`; the error text itself is
 *   NEVER shown (static hint only).
 * - A result of a superseded scope or after unmount is dropped (no state
 *   update); unmount / `args → null` disposes the gate and clears the tick.
 * - Polling continues while the list is unavailable (an installed
 *   metrics-server lights the columns up without a reconnect — Q11).
 */
import type { MetricsListState, PodUsageList, PodUsageListArgs, PodUsageSummary } from "../api";
import { podUsageList } from "../api";

export type LoadUsageList = (args: PodUsageListArgs) => Promise<PodUsageList>;

/** Tick of the auto-refresh check; the 15 s floor lives in `RefreshGate`. */
export const USAGE_TICK_MS = 1000;

/** Static hint when `podUsageList` itself rejects (never the error text). */
export const USAGE_LIST_ERROR_HINT = "press r to retry — check the cluster connection";

export type PodUsageListView = {
  /** `null` = nothing received yet for the current scope. */
  state: MetricsListState | null;
  index: ReadonlyMap<string, PodUsageSummary>;
  /** `Date.now()` when the last result (or rejection) of this scope arrived. */
  receivedAt: number | null;
  truncated: boolean;
  itemCount: number;
  /** Latched: some result of this scope was `available`. */
  everAvailable: boolean;
};

export const IDLE_USAGE_VIEW: PodUsageListView = {
  state: null,
  index: new Map(),
  receivedAt: null,
  truncated: false,
  itemCount: 0,
  everAvailable: false,
};

export function usePodUsageList(
  args: PodUsageListArgs | null,
  refreshToken: number,
  load: LoadUsageList = podUsageList,
): PodUsageListView {
  void args;
  void refreshToken;
  void load;
  return IDLE_USAGE_VIEW;
}
