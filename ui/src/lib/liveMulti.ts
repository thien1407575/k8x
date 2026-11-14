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
 *
 * CS-06b-2b (security review cs-06b-2a MEDIUM Q9 — openspec/changes/
 * cs-06b-2b-columns-views/design.md §Merged cap; tests
 * `liveMulti.cap.test.ts`) — SUPERSEDES the counts of rules 1–3 above:
 * - `partLoad(live)` = committed rows + open staging rows (`rows.size +
 *   (staging?.size ?? 0)`) — what the part holds in memory.
 * - "projected" size of a part = its staging size while a resync is open,
 *   else its committed size (the NEXT snapshot — a same-cluster resubscribe
 *   keeps stale committed rows next to the new staging; counting both
 *   against the UX threshold would trip on a plain `-L` toggle).
 * - Rule 0 (new, first): `state.collapsed` → `live.rows` empty, `synced:
 *   false`, `status: { state: "tooLarge", ...state.collapsed }`; failures
 *   as usual.
 * - Rule 1: `count` = Σ over non-failed parts of (`tooLarge` ? its `count`
 *   : `partLoad`); `limit` = `opts.allowLarge ? hardMax : threshold`.
 * - Rule 2: `!opts.allowLarge` and Σ projected (non-failed parts) >
 *   `threshold` → `{ count: Σ projected, limit: threshold }`.
 * - Rule 3: Σ `partLoad` (non-failed parts) > `hardMax` → `{ count: Σ
 *   partLoad, limit: hardMax }` — the memory bound covers staged rows.
 *   `hardMax` = `opts.hardMax ?? MERGED_HARD_MAX_ROWS`.
 * - `collapseMulti(state, opts)`: when `state` is not collapsed and
 *   `multiView(state, opts).live.status` is `tooLarge` → a state whose every
 *   part is a COUNT-ONLY placeholder `{ ...initialLiveState(), clusterId:
 *   state.clusterId, status }` with `status` = the part's own `failed`
 *   status for a failed part, else `{ state: "stopped" }` (rows empty,
 *   `staging: null`, `subscriptionId: null` — late batches of the closed
 *   watches are then dropped by `applyMultiBatch`, same reference), plus
 *   `collapsed` = the pre-collapse `{ count, limit }` (the warning never
 *   changes). Otherwise returns `state` itself. Never mutates.
 * - `subscribeMulti` always returns a state WITHOUT `collapsed` (a new run).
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
  /**
   * CS-06b-2b: set by {@link collapseMulti} after a merged `tooLarge` — the
   * frozen warning; every part is then a count-only placeholder. ABSENT
   * otherwise.
   */
  collapsed?: { count: number; limit: number };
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
  /** CS-06b-2b: merged memory ceiling, default {@link MERGED_HARD_MAX_ROWS}. */
  hardMax?: number;
};

/** CS-06b-2b: rows a part holds in memory — committed + open staging. */
export function partLoad(live: LiveState): number {
  return live.rows.size + (live.staging?.size ?? 0);
}

/** CS-06b-2b: the NEXT snapshot of a part — staging while a resync is open, else committed. */
function projectedSize(live: LiveState): number {
  return live.staging !== null ? live.staging.size : live.rows.size;
}

/**
 * CS-06b-2b: drop every part to a count-only placeholder once the merged
 * view is `tooLarge` (file header) — else `state` itself.
 */
export function collapseMulti(state: MultiLiveState, opts: MultiViewOptions): MultiLiveState {
  if (state.collapsed !== undefined) return state;
  const status = multiView(state, opts).live.status;
  if (status.state !== "tooLarge") return state;
  return forceCollapse(state, { count: status.count, limit: status.limit });
}

/**
 * CS-06b-2c-1 (cs-06b-2b security review L1 — openspec/changes/
 * cs-06b-2c-columns-autocomplete/design.md §Pending buffer — frozen; test
 * `liveMulti.pending.test.ts`): batches that arrive while a subset run is
 * still opening are buffered by the App before the multi store knows the
 * new subscription ids. The buffer is bounded by the merged memory cap.
 * - `rows` = number of `upsert` deltas buffered so far (the batches stored
 *   plus the batch that overflowed);
 * - while `rows <= hardMax` the batch is appended to `batches`;
 * - once `rows > hardMax` → `overflow: true` and `batches` becomes `[]`
 *   (`rows` freezes — the warning count, as `collapseMulti`); an overflowed
 *   buffer is returned AS IS for every later batch (never stored/counted);
 * - never mutates its input. `hardMax` default {@link MERGED_HARD_MAX_ROWS}.
 */
export type PendingBuffer = {
  batches: readonly WatchBatch[];
  rows: number;
  overflow: boolean;
};

export const EMPTY_PENDING: PendingBuffer = { batches: [], rows: 0, overflow: false };

/**
 * CS-06b-2c-2 (security review LOW-2; design.md §LOW-2 — frozen; test
 * `liveMulti.pending.batches.test.ts`): ADDITIVE cap on the NUMBER of
 * buffered batches (delete-only / empty batches bypass the upsert cap). The
 * upsert-count semantics of `rows` do not change. When storing one more batch
 * would exceed `maxBatches` → `overflow: true`, `batches: []` and `rows`
 * becomes `max(rows, hardMax + 1)` (so the warning count always exceeds the
 * limit); an overflowed buffer is returned AS IS afterwards.
 */
export const MAX_PENDING_BATCHES = 10_000;

export function bufferPending(
  buf: PendingBuffer,
  batch: WatchBatch,
  hardMax: number = MERGED_HARD_MAX_ROWS,
  maxBatches: number = MAX_PENDING_BATCHES,
): PendingBuffer {
  if (buf.overflow) return buf; // frozen — never stored/counted again
  let rows = buf.rows;
  for (const delta of batch.deltas) {
    if (delta.op === "upsert") rows += 1;
  }
  if (rows > hardMax) {
    // Drop the stored batches; the count freezes as the warning count.
    return { batches: [], rows, overflow: true };
  }
  // CS-06b-2c-2 (LOW-2, design.md D-3): ADDITIVE batch-count cap — delete-only
  // and empty batches bypass the upsert cap above. The warning count always
  // exceeds the limit, even when no upsert was ever seen.
  if (buf.batches.length >= maxBatches) {
    return { batches: [], rows: Math.max(rows, hardMax + 1), overflow: true };
  }
  return { batches: [...buf.batches, batch], rows, overflow: false };
}

/**
 * CS-06b-2c-1 (L1): collapse every part to a count-only placeholder (as
 * {@link collapseMulti}) with the GIVEN warning — used when the pending
 * buffer overflowed before the multi store could count it. Already
 * collapsed → `state` itself. Never mutates.
 */
export function forceCollapse(
  state: MultiLiveState,
  collapsed: { count: number; limit: number },
): MultiLiveState {
  if (state.collapsed !== undefined) return state;
  // Count-only placeholders: rows empty, staging null, subscriptionId null —
  // applyMultiBatch then drops every late batch of the closed watches.
  const parts = state.parts.map(
    (part): NsPart => ({
      namespace: part.namespace,
      live: {
        ...initialLiveState(),
        clusterId: state.clusterId,
        status: part.live.status.state === "failed" ? part.live.status : { state: "stopped" },
      },
    }),
  );
  return { clusterId: state.clusterId, parts, collapsed };
}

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

/** Merged status — rules 1–8 of the file header (first match wins; 2b counts). */
function mergedStatus(
  parts: readonly NsPart[],
  okParts: readonly NsPart[],
  allowLarge: boolean,
  threshold: number,
  hardMax: number,
): LiveStatus {
  // 1. A part tripped Rust's own gate → merged count = Σ (its tooLarge count,
  //    or its partLoad — committed + staging — for every other non-failed part).
  if (okParts.some((p) => p.live.status.state === "tooLarge")) {
    let count = 0;
    for (const p of okParts) {
      const st = p.live.status;
      count += st.state === "tooLarge" ? st.count : partLoad(p.live);
    }
    return { state: "tooLarge", count, limit: allowLarge ? hardMax : threshold };
  }
  // 2. UXR-10 over the PROJECTED merged snapshot (staging while a resync is
  //    open, else committed rows; no uid de-dup — namespaces are disjoint).
  if (!allowLarge) {
    let projected = 0;
    for (const p of okParts) projected += projectedSize(p.live);
    if (projected > threshold) {
      return { state: "tooLarge", count: projected, limit: threshold };
    }
  }
  // 3. Merged memory bound (committed + staging) — even after "Load anyway".
  let load = 0;
  for (const p of okParts) load += partLoad(p.live);
  if (load > hardMax) {
    return { state: "tooLarge", count: load, limit: hardMax };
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
  const hardMax = opts.hardMax ?? MERGED_HARD_MAX_ROWS;
  const failures: NsFailure[] = [];
  const okParts: NsPart[] = [];
  for (const part of state.parts) {
    const st = part.live.status;
    if (st.state === "failed") failures.push({ namespace: part.namespace, error: st.error });
    else okParts.push(part);
  }

  // lastUpdate = max over ALL parts (failed ones included).
  let lastUpdate: number | null = null;
  for (const part of state.parts) {
    const t = part.live.lastUpdate;
    if (t !== null && (lastUpdate === null || t > lastUpdate)) lastUpdate = t;
  }

  // Rule 0 (CS-06b-2b): collapsed → count-only view with the FROZEN warning;
  // failures stay visible, nothing else renders.
  if (state.collapsed !== undefined) {
    return {
      live: {
        clusterId: state.clusterId,
        subscriptionId: null,
        rows: new Map<string, PodEntry>(),
        staging: null,
        synced: false,
        status: { state: "tooLarge", count: state.collapsed.count, limit: state.collapsed.limit },
        lastSeq: 0,
        lastUpdate,
      },
      failures,
    };
  }

  // Union of the committed rows of the non-failed parts, in part order;
  // de-duplicated by uid (first part wins). Failed parts' rows leave the merge.
  const rows = new Map<string, PodEntry>();
  for (const part of okParts) {
    for (const [uid, entry] of part.live.rows) {
      if (!rows.has(uid)) rows.set(uid, entry);
    }
  }

  return {
    live: {
      clusterId: state.clusterId,
      subscriptionId: null,
      rows,
      staging: null,
      synced: okParts.length > 0 && okParts.every((p) => p.live.synced),
      status: mergedStatus(state.parts, okParts, opts.allowLarge, threshold, hardMax),
      lastSeq: 0,
      lastUpdate,
    },
    failures,
  };
}
