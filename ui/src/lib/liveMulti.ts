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
import type { LiveState } from "./liveStore";
import { initialLiveState } from "./liveStore";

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
  // STUB (CS-06b-2a [red]) — implementer: contract above.
  void state;
  void clusterId;
  void opened;
  return initialMultiState();
}

export function applyMultiBatch(state: MultiLiveState, batch: WatchBatch, now: number): MultiLiveState {
  // STUB (CS-06b-2a [red]) — implementer: contract above.
  void batch;
  void now;
  return state;
}

export function multiView(state: MultiLiveState, opts: MultiViewOptions): MultiView {
  // STUB (CS-06b-2a [red]) — implementer: contract above.
  void opts;
  return { live: { ...initialLiveState(), clusterId: state.clusterId }, failures: [] };
}
