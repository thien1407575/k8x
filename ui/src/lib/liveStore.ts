/**
 * Live pods store (CS-06) — pure reducer over `watch-batch` events.
 *
 * Contract (design.md §UI live store — frozen):
 * - `subscribe(state, clusterId, subscriptionId)` starts a new subscription.
 *   Same cluster → committed rows are KEPT (shown stale) until the new
 *   subscription's first `resyncDone`, so a filter change or a failed
 *   resubscribe never blanks the table. Different cluster → rows cleared
 *   (UXR-1: never show cluster A's rows under cluster B). `lastSeq` resets to 0,
 *   `status` to `{ state: "syncing" }`.
 * - `applyBatch` ignores batches whose `clusterId` or `subscriptionId` do not
 *   match (ipc-contract §8.4) and batches with `seq` ≤ the last applied one.
 * - `resyncStart` opens a staging set; upserts/deletes go to staging until
 *   `resyncDone`, which REPLACES the committed rows with staging (rows that
 *   vanished during a 410 relist disappear). Outside a resync, upsert/delete
 *   patch committed rows by `uid`.
 * - `status` (when present) replaces `state.status`; `lastUpdate` = `now` for
 *   every applied batch.
 * - `rowsOf` returns committed rows sorted by (namespace, name).
 * - `liveAgeSecs` = from `createdAt` when present, else `row.ageSecs` +
 *   seconds since `receivedAt` (ipc-contract §11.9); `null` when neither.
 * Never mutates its input.
 *
 * STUB (red commit) — implementer fills in.
 */
import type { PodRow, WatchBatch, WatchStatus } from "./api";

export type PodEntry = {
  uid: string;
  resourceVersion: string;
  createdAt: string | null;
  row: PodRow;
  /** `now` (ms) of the batch that delivered this version. */
  receivedAt: number;
};

export type LiveStatus = WatchStatus | { state: "idle" };

export type LiveState = {
  clusterId: string | null;
  subscriptionId: string | null;
  /** Committed rows by uid. */
  rows: ReadonlyMap<string, PodEntry>;
  /** Open resync set, `null` outside a resync. */
  staging: ReadonlyMap<string, PodEntry> | null;
  /** True once the CURRENT subscription delivered its first `resyncDone`. */
  synced: boolean;
  status: LiveStatus;
  lastSeq: number;
  /** ms of the last applied batch, `null` before any. */
  lastUpdate: number | null;
};

export function initialLiveState(): LiveState {
  return {
    clusterId: null,
    subscriptionId: null,
    rows: new Map(),
    staging: null,
    synced: false,
    status: { state: "idle" },
    lastSeq: 0,
    lastUpdate: null,
  };
}

export function subscribe(state: LiveState, clusterId: string, subscriptionId: string): LiveState {
  void clusterId;
  void subscriptionId;
  return state;
}

export function applyBatch(state: LiveState, batch: WatchBatch, now: number): LiveState {
  void batch;
  void now;
  return state;
}

export function rowsOf(state: LiveState): PodEntry[] {
  void state;
  return [];
}

export function liveAgeSecs(entry: PodEntry, now: number): number | null {
  void entry;
  void now;
  return null;
}
