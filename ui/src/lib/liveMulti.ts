/**
 * Namespace-subset live store (CS-06b-2a, UXR-12) — pure, no I/O.
 *
 * DECISION (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §DECISION
 * UXR-12 — architect ruling, binding): a subset `-n a,b,c` is served by ONE
 * existing pods watch PER namespace (namespace-scoped RBAC users cannot list
 * across all namespaces, so `-A` + a local filter is never used). This module
 * holds one CS-06 {@link LiveState} per namespace — driven by the UNCHANGED
 * `subscribe` / `applyBatch` of `liveStore.ts` — and derives ONE merged,
 * CS-06-shaped `LiveState` for the existing render path.
 *
 * Contract (frozen; tests `liveMulti.test.ts`):
 * - `subscribeMulti(state, clusterId, opened)` — one part per `opened` entry,
 *   in that order. An entry with `subscriptionId` → part live =
 *   `subscribe(prev, clusterId, subscriptionId)` where `prev` is the part of
 *   the SAME namespace in `state` when `state.clusterId === clusterId` (its
 *   committed rows stay, shown stale, until the new resync — CS-06 rule),
 *   else `initialLiveState()`. An entry with `error` (the `watchPods` call
 *   was rejected synchronously, e.g. the per-cluster cap) → a part whose
 *   live is `initialLiveState()` with `clusterId` set and
 *   `status: { state: "failed", error }` (no subscription). Never mutates.
 * - `applyMultiBatch(state, batch, now)` — routes the batch to the part whose
 *   `live.subscriptionId === batch.subscriptionId` (and `batch.clusterId ===
 *   state.clusterId`) through `applyBatch`; no match → returns `state` itself
 *   (same reference). Other parts are untouched (same references).
 * - `multiView(state, opts)` → `{ live, failures }`:
 *   - `failures` = parts whose status is `failed`, in part order
 *     (`{ namespace, error }`). Failed parts are ISOLATED: their rows are
 *     excluded from the merge; every other part keeps streaming.
 *   - `live.rows` = union of the committed rows of the non-failed parts in
 *     part order, de-duplicated by `uid` (first part wins). `staging: null`,
 *     `subscriptionId: null`, `lastSeq: 0`, `clusterId: state.clusterId`,
 *     `lastUpdate` = max over ALL parts (`null` when none).
 *   - `live.synced` = at least one non-failed part AND every non-failed part
 *     is synced.
 *   - `live.status`, first matching rule:
 *     1. a non-failed part is `tooLarge` → `{ state: "tooLarge", count, limit }`
 *        with `count` = Σ over non-failed parts of (`tooLarge` ? its `count`
 *        : its committed row count) and `limit` = `opts.allowLarge ?
 *        MERGED_HARD_MAX_ROWS : threshold`;
 *     2. `!opts.allowLarge` and merged rows > `threshold` → `tooLarge`
 *        `{ count: merged size, limit: threshold }` (UXR-10 over the MERGED
 *        set — each watch alone is gated by Rust at the same threshold);
 *     3. merged rows > {@link MERGED_HARD_MAX_ROWS} → `tooLarge`
 *        `{ count: merged size, limit: MERGED_HARD_MAX_ROWS }`;
 *     4. no parts → `{ state: "idle" }`; every part failed → the FIRST part's
 *        `failed` status;
 *     5. any non-failed part `syncing` → `syncing`;
 *     6. any non-failed part `reconnecting` → `reconnecting` with the MAX
 *        `attempt`;
 *     7. any non-failed part `live` → `live`;
 *     8. otherwise → `stopped`.
 *   `threshold` = `opts.threshold ?? MERGED_LARGE_LIST_THRESHOLD`.
 *   When the view is `tooLarge` the App unwatches EVERY part (no part keeps
 *   streaming) and "Load anyway" resubscribes every namespace with
 *   `allowLarge: true`.
 */
import type { IpcError, WatchBatch } from "./api";
import type { LiveState, LiveStatus, PodEntry } from "./liveStore";
import { applyBatch, initialLiveState, subscribe } from "./liveStore";

/** UXR-10 threshold over the merged set (mirrors Rust `DEFAULT_LARGE_LIST_THRESHOLD`). */
export const MERGED_LARGE_LIST_THRESHOLD = 2000;
/** Merged ceiling even after "Load anyway" (mirrors Rust `HARD_MAX_ROWS`). */
export const MERGED_HARD_MAX_ROWS = 50_000;

/** Result of opening one namespace's watch. */
export type NsOpen =
  | { namespace: string; subscriptionId: string }
  | { namespace: string; error: IpcError };

export type NsPart = {
  namespace: string;
  /** CS-06 store of this namespace (`subscriptionId: null` when the open failed). */
  live: LiveState;
};

export type MultiLiveState = {
  clusterId: string | null;
  /** In requested namespace order. */
  parts: readonly NsPart[];
};

export type NsFailure = { namespace: string; error: IpcError };

export type MultiView = {
  /** Merged, CS-06-shaped state for the existing pods render path. */
  live: LiveState;
  /** Failed namespaces, in part order. */
  failures: NsFailure[];
};

export type MultiViewOptions = {
  allowLarge: boolean;
  /** Default {@link MERGED_LARGE_LIST_THRESHOLD}. */
  threshold?: number;
};

export function initialMultiState(): MultiLiveState {
  return { clusterId: null, parts: [] };
}

export function subscribeMulti(
  state: MultiLiveState,
  clusterId: string,
  opened: readonly NsOpen[],
): MultiLiveState {
  const sameCluster = state.clusterId === clusterId;
  const parts = opened.map((open): NsPart => {
    if ("error" in open) {
      // Synchronous rejection (cap, invalid, …): a failed part, no subscription.
      const failed: LiveStatus = { state: "failed", error: open.error };
      return {
        namespace: open.namespace,
        live: { ...initialLiveState(), clusterId, status: failed },
      };
    }
    // Same cluster → the namespace's committed rows stay (shown stale) until
    // its own new resyncDone (CS-06 rule, per part).
    const prev = sameCluster
      ? state.parts.find((p) => p.namespace === open.namespace)
      : undefined;
    return {
      namespace: open.namespace,
      live: subscribe(prev ? prev.live : initialLiveState(), clusterId, open.subscriptionId),
    };
  });
  return { clusterId, parts };
}

export function applyMultiBatch(state: MultiLiveState, batch: WatchBatch, now: number): MultiLiveState {
  if (batch.clusterId !== state.clusterId) return state;
  const idx = state.parts.findIndex((p) => p.live.subscriptionId === batch.subscriptionId);
  if (idx < 0) return state; // unknown subscription — same reference
  const part = state.parts[idx];
  const live = applyBatch(part.live, batch, now);
  if (live === part.live) return state; // dropped (stale seq) — same reference
  const parts = state.parts.slice();
  parts[idx] = { namespace: part.namespace, live };
  return { clusterId: state.clusterId, parts };
}

/** Merged status — rules 1–8 of the file header (first match wins). */
function mergedStatus(
  parts: readonly NsPart[],
  okParts: readonly NsPart[],
  mergedCount: number,
  allowLarge: boolean,
  threshold: number,
): LiveStatus {
  // 1. A part tripped Rust's own gate → merged count = Σ (its tooLarge count,
  //    or its committed rows for every other non-failed part).
  if (okParts.some((p) => p.live.status.state === "tooLarge")) {
    let count = 0;
    for (const p of okParts) {
      const st = p.live.status;
      count += st.state === "tooLarge" ? st.count : p.live.rows.size;
    }
    return { state: "tooLarge", count, limit: allowLarge ? MERGED_HARD_MAX_ROWS : threshold };
  }
  // 2. UXR-10 over the MERGED set (each watch alone is gated by Rust).
  if (!allowLarge && mergedCount > threshold) {
    return { state: "tooLarge", count: mergedCount, limit: threshold };
  }
  // 3. Merged hard cap — even after "Load anyway".
  if (mergedCount > MERGED_HARD_MAX_ROWS) {
    return { state: "tooLarge", count: mergedCount, limit: MERGED_HARD_MAX_ROWS };
  }
  // 4. No parts → idle; every part failed → the FIRST failure.
  if (parts.length === 0) return { state: "idle" };
  if (okParts.length === 0) return parts[0].live.status;
  // 5–7. syncing > reconnecting (max attempt) > live.
  if (okParts.some((p) => p.live.status.state === "syncing")) return { state: "syncing" };
  let attempt = 0;
  let reconnecting = false;
  for (const p of okParts) {
    const st = p.live.status;
    if (st.state === "reconnecting") {
      reconnecting = true;
      attempt = Math.max(attempt, st.attempt);
    }
  }
  if (reconnecting) return { state: "reconnecting", attempt };
  if (okParts.some((p) => p.live.status.state === "live")) return { state: "live" };
  // 8. Otherwise stopped.
  return { state: "stopped" };
}

export function multiView(state: MultiLiveState, opts: MultiViewOptions): MultiView {
  const threshold = opts.threshold ?? MERGED_LARGE_LIST_THRESHOLD;
  const failures: NsFailure[] = [];
  const okParts: NsPart[] = [];
  for (const part of state.parts) {
    const st = part.live.status;
    if (st.state === "failed") failures.push({ namespace: part.namespace, error: st.error });
    else okParts.push(part);
  }

  // Union of the committed rows of the non-failed parts, in part order;
  // de-duplicated by uid (first part wins). Failed parts' rows leave the merge.
  const rows = new Map<string, PodEntry>();
  for (const part of okParts) {
    for (const [uid, entry] of part.live.rows) {
      if (!rows.has(uid)) rows.set(uid, entry);
    }
  }

  // lastUpdate = max over ALL parts (failed ones included).
  let lastUpdate: number | null = null;
  for (const part of state.parts) {
    const t = part.live.lastUpdate;
    if (t !== null && (lastUpdate === null || t > lastUpdate)) lastUpdate = t;
  }

  return {
    live: {
      clusterId: state.clusterId,
      subscriptionId: null,
      rows,
      staging: null,
      synced: okParts.length > 0 && okParts.every((p) => p.live.synced),
      status: mergedStatus(state.parts, okParts, rows.size, opts.allowLarge, threshold),
      lastSeq: 0,
      lastUpdate,
    },
    failures,
  };
}
