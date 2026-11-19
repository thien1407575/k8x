/**
 * `useNodeUsageList` (CS-29a, slice 29-3) — polls `nodeUsageList` for the
 * Nodes table. FROZEN STUB: signature final, body placeholder (tests
 * `useNodeUsageList.test.tsx`).
 *
 * Contract: identical to `usePodUsageList` (CS-17 Step B) with the scope =
 * the cluster id — idle when `clusterId === null || !enabled`; one
 * `RefreshGate` per scope, immediate load, 15 s auto floor (visible document
 * only), manual refresh on `refreshToken` change (1 s floor, dropped while in
 * flight), at most one request in flight, stale results dropped after a scope
 * change / unmount, a rejection becomes `unavailable/error` with the static
 * `USAGE_LIST_ERROR_HINT` (never the error text), polling continues while
 * unavailable. `index` is `indexNodeUsage(list)` (key = node name).
 */
import type { MetricsListState, NodeUsageList, NodeUsageSummary } from "../api";
import { nodeUsageList } from "../api";

export type LoadNodeUsageList = (clusterId: string) => Promise<NodeUsageList>;

export type NodeUsageListView = {
  /** `null` = nothing received yet for the current scope. */
  state: MetricsListState | null;
  index: ReadonlyMap<string, NodeUsageSummary>;
  /** `Date.now()` when the last result (or rejection) of this scope arrived. */
  receivedAt: number | null;
  truncated: boolean;
  itemCount: number;
  /** Latched: some result of this scope was `available`. */
  everAvailable: boolean;
};

export const IDLE_NODE_USAGE_VIEW: NodeUsageListView = {
  state: null,
  index: new Map(),
  receivedAt: null,
  truncated: false,
  itemCount: 0,
  everAvailable: false,
};

export function useNodeUsageList(
  clusterId: string | null,
  enabled: boolean,
  refreshToken: number = 0,
  load: LoadNodeUsageList = nodeUsageList,
): NodeUsageListView {
  void [clusterId, enabled, refreshToken, load];
  return IDLE_NODE_USAGE_VIEW; // PLACEHOLDER (red)
}
