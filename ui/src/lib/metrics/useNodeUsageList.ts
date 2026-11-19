/**
 * `useNodeUsageList` (CS-29a, slice 29-3) — polls `nodeUsageList` for the
 * Nodes table. Signature frozen by the planner (tests
 * `useNodeUsageList.test.tsx`; OQ4 ruling: mirrors `usePodUsageList` with the
 * injectable loader, design.md reconciled at G2).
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
import { useCallback, useEffect, useRef, useState } from "react";
import type { MetricsListState, NodeUsageList, NodeUsageSummary } from "../api";
import { nodeUsageList } from "../api";
import { indexNodeUsage } from "./nodeUsage";
import { RefreshGate } from "./usage";
import { USAGE_LIST_ERROR_HINT, USAGE_TICK_MS } from "./usePodUsageList";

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
  const [view, setView] = useState<NodeUsageListView>(IDLE_NODE_USAGE_VIEW);
  // Scope = the cluster id; idle while no cluster or the tab is not enabled.
  const scopeKey = clusterId === null || !enabled ? null : clusterId;

  // Latest values for callbacks that must not go stale: the scope effect is
  // keyed on the scope IDENTITY (same cluster → no reload), not on the loader
  // reference (same pattern as usePodUsageList).
  const clusterRef = useRef(clusterId);
  clusterRef.current = clusterId;
  const loadRef = useRef(load);
  loadRef.current = load;

  const gateRef = useRef<RefreshGate | null>(null);
  // Bumped on every scope change / unmount: a result whose epoch no longer
  // matches is dropped (superseded scope or unmounted hook — no state update).
  const epochRef = useRef(0);

  const startLoad = useCallback((manual: boolean) => {
    const gate = gateRef.current;
    const id = clusterRef.current;
    if (gate === null || id === null) return;
    // The gate enforces the floors (auto 15 s / manual 1 s), the single
    // in-flight cap and dispose; a refused start is DROPPED, never queued.
    if (!gate.tryStart(manual)) return;
    const epoch = epochRef.current;
    loadRef.current(id).then(
      (list) => {
        gate.finish();
        if (epochRef.current !== epoch) return;
        setView((prev) => ({
          state: list.state,
          index: indexNodeUsage(list),
          receivedAt: Date.now(),
          truncated: list.truncated,
          itemCount: list.items.length,
          everAvailable: prev.everAvailable || list.state.state === "available",
        }));
      },
      () => {
        gate.finish();
        if (epochRef.current !== epoch) return;
        // Static copy only — the IpcError text never reaches the view.
        setView((prev) => ({
          state: { state: "unavailable", reason: "error", hint: USAGE_LIST_ERROR_HINT },
          index: new Map(),
          receivedAt: Date.now(),
          truncated: false,
          itemCount: 0,
          everAvailable: prev.everAvailable,
        }));
      },
    );
  }, []);

  // One gate per scope: mount / scope change → reset the view and start ONE
  // immediate load; a USAGE_TICK_MS tick drives the 15 s auto floor, only
  // while the document is visible (hidden → no auto load; the next tick after
  // becoming visible may load). Polling continues while unavailable — an
  // installed metrics-server lights the columns up without a reconnect.
  useEffect(() => {
    if (scopeKey === null) {
      setView(IDLE_NODE_USAGE_VIEW);
      return;
    }
    setView(IDLE_NODE_USAGE_VIEW);
    const gate = new RefreshGate();
    gateRef.current = gate;
    startLoad(false);
    const tick = window.setInterval(() => {
      if (document.visibilityState !== "hidden") startLoad(false);
    }, USAGE_TICK_MS);
    return () => {
      window.clearInterval(tick);
      gate.dispose();
      gateRef.current = null;
      epochRef.current += 1;
    };
  }, [scopeKey, startLoad]);

  // Manual refresh (r / Refresh): every token change AFTER mount tries a
  // manual start (1 s floor). While a load is in flight the gate refuses —
  // dropped, never queued. Works while the document is hidden.
  const prevTokenRef = useRef(refreshToken);
  useEffect(() => {
    if (refreshToken === prevTokenRef.current) return;
    prevTokenRef.current = refreshToken;
    startLoad(true);
  }, [refreshToken, startLoad]);

  return view;
}
