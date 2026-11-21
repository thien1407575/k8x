/**
 * `useHistory` (CS-32 slice 32-3) — loads one Prometheus history query.
 *
 * STUB (red): signature FROZEN, body placeholder. Contract — test
 * `useHistory.test.tsx`:
 * - `args === null` -> idle: no call.
 * - Scope = (clusterId, target, request) by CONTENT. Mount / scope change:
 *   previous result is dropped (`history: null`), ONE load starts immediately
 *   (a window / metric / target change is a user action — no floor), a result
 *   of the superseded scope is ignored.
 * - NO automatic polling (24 h charts are expensive).
 * - Manual refresh = every `refreshToken` change after mount: dropped while a
 *   load is in flight (never queued); dropped within `HISTORY_REFRESH_FLOOR_MS`
 *   of the previous START when the last result was `available`; within 1 s
 *   when the last result was unavailable / rejected (so Retry works). The
 *   previous history stays visible while a manual reload runs.
 * - Rejection -> `history` = synthetic `unavailable` / `error` with
 *   `HISTORY_ERROR_HINT` (the error text never reaches the view).
 * - Unmount disposes; a late result is dropped (no state update).
 */
import type { HistoryRequest } from "../bindings";
import type { PromHistory } from "../api";

export type LoadHistory = (clusterId: string, target: string, request: HistoryRequest) => Promise<PromHistory>;

export type HistoryArgs = { clusterId: string; target: string; request: HistoryRequest };

export type HistoryView = {
  loading: boolean;
  history: PromHistory | null;
  /** `Date.now()` when the last result (or rejection) of this scope arrived. */
  receivedAt: number | null;
  /** `Date.now()` of the last load START of this scope (cool-down anchor for the UI). */
  startedAt: number | null;
};

export const HISTORY_ERROR_HINT = "history request failed — check the cluster connection and retry";

export const IDLE_HISTORY_VIEW: HistoryView = { loading: false, history: null, receivedAt: null, startedAt: null };

export function useHistory(_args: HistoryArgs | null, _refreshToken: number, _load?: LoadHistory): HistoryView {
  return IDLE_HISTORY_VIEW;
}
