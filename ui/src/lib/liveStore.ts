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
 * - CS-06b-2a (additive): an `upsert` that carries `labels` stores them as
 *   `entry.labels`; an upsert without `labels` yields an entry WITHOUT the
 *   key (absent, not `undefined`/`null`) — every CS-06 entry keeps its shape.
 */
import type { PodDelta, PodRow, WatchBatch, WatchStatus } from "./api";
import type { PodLabels } from "./bindings";

export type PodEntry = {
  uid: string;
  resourceVersion: string;
  createdAt: string | null;
  row: PodRow;
  /** `now` (ms) of the batch that delivered this version. */
  receivedAt: number;
  /** CS-06b-2a: sanitized labels — only on `includeLabels` subscriptions. */
  labels?: PodLabels;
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

/** Build an entry from an `upsert` delta, stamping the delivery time. */
function entryFrom(delta: Extract<PodDelta, { op: "upsert" }>, now: number): PodEntry {
  const entry: PodEntry = {
    uid: delta.uid,
    resourceVersion: delta.resourceVersion,
    createdAt: delta.createdAt ?? null,
    row: delta.row,
    receivedAt: now,
  };
  // CS-06b-2a (additive): labels only when the subscription asked for them —
  // otherwise the key is ABSENT (every CS-06 entry keeps its exact shape).
  if (delta.labels !== undefined) entry.labels = delta.labels;
  return entry;
}

function compareRows(a: PodEntry, b: PodEntry): number {
  const an = a.row.namespace;
  const bn = b.row.namespace;
  if (an !== bn) return an < bn ? -1 : 1;
  const anm = a.row.name;
  const bnm = b.row.name;
  if (anm !== bnm) return anm < bnm ? -1 : 1;
  return 0;
}

export function subscribe(state: LiveState, clusterId: string, subscriptionId: string): LiveState {
  const sameCluster = state.clusterId === clusterId;
  return {
    clusterId,
    subscriptionId,
    // Same cluster → keep committed rows (shown stale) until the new
    // subscription's first resyncDone; different cluster → clear (UXR-1).
    rows: sameCluster ? state.rows : new Map<string, PodEntry>(),
    staging: null,
    synced: false,
    status: { state: "syncing" },
    lastSeq: 0,
    lastUpdate: sameCluster ? state.lastUpdate : null,
  };
}

export function applyBatch(state: LiveState, batch: WatchBatch, now: number): LiveState {
  // ipc-contract §8.4: drop batches for another cluster/subscription, and any
  // batch whose seq does not advance past the last applied one (replay/stale).
  if (
    batch.clusterId !== state.clusterId ||
    batch.subscriptionId !== state.subscriptionId ||
    batch.seq <= state.lastSeq
  ) {
    return state;
  }

  let rows = state.rows;
  let staging = state.staging;
  let synced = state.synced;
  // Copy-on-write guards so we never mutate the input state's Maps.
  let rowsOwned = false;
  let stagingOwned = false;

  const ownRows = (): Map<string, PodEntry> => {
    if (!rowsOwned) {
      rows = new Map(rows);
      rowsOwned = true;
    }
    return rows as Map<string, PodEntry>;
  };
  const ownStaging = (): Map<string, PodEntry> => {
    if (!stagingOwned) {
      staging = new Map(staging ?? []);
      stagingOwned = true;
    }
    return staging as Map<string, PodEntry>;
  };

  for (const delta of batch.deltas) {
    switch (delta.op) {
      case "resyncStart":
        // Open a fresh staging set (owned); committed rows stay visible.
        staging = new Map<string, PodEntry>();
        stagingOwned = true;
        break;
      case "upsert": {
        const entry = entryFrom(delta, now);
        if (staging) ownStaging().set(entry.uid, entry);
        else ownRows().set(entry.uid, entry);
        break;
      }
      case "delete":
        if (staging) ownStaging().delete(delta.uid);
        else ownRows().delete(delta.uid);
        break;
      case "resyncDone":
        // Replace committed rows with the staged set (a 410 relist drops rows
        // that vanished). Only when a resync is actually open.
        if (staging) {
          rows = staging;
          rowsOwned = stagingOwned;
          staging = null;
          stagingOwned = false;
          synced = true;
        }
        break;
    }
  }

  return {
    clusterId: state.clusterId,
    subscriptionId: state.subscriptionId,
    rows,
    staging,
    synced,
    status: batch.status != null ? batch.status : state.status,
    lastSeq: batch.seq,
    lastUpdate: now,
  };
}

export function rowsOf(state: LiveState): PodEntry[] {
  return [...state.rows.values()].sort(compareRows);
}

export function liveAgeSecs(entry: PodEntry, now: number): number | null {
  if (entry.createdAt != null) {
    const created = Date.parse(entry.createdAt);
    if (!Number.isNaN(created)) {
      return Math.max(0, Math.floor((now - created) / 1000));
    }
  }
  const ageSecs = entry.row.ageSecs;
  if (ageSecs != null) {
    return ageSecs + Math.floor((now - entry.receivedAt) / 1000);
  }
  return null;
}
