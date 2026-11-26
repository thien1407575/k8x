/**
 * CS-41 — React glue for the pod Inspector prefetch cache
 * (openspec/changes/cs-41-inspector-prefetch/design.md §4). One cache per App
 * mount; memory only; cleared on unmount.
 */
import { useEffect, useRef } from "react";
import { describePod } from "./api";
import { ALL_NAMESPACES } from "./shell/activity";
import { createInspectorPrefetch, type InspectorPrefetch, type PodRef } from "./inspectorPrefetch";

export type UseInspectorPrefetchArgs = {
  enabled: boolean;
  clusterId: string | null;
  /** The live activity's namespace pin (all-namespaces allowed; rows carry their own namespace). */
  namespace: string | null;
  /** Displayed rows in display order. */
  rows: readonly PodRef[];
  count: number;
};

export function useInspectorPrefetch({
  enabled,
  clusterId,
  namespace,
  rows,
  count,
}: UseInspectorPrefetchArgs): InspectorPrefetch {
  const prefetchRef = useRef<InspectorPrefetch | null>(null);
  if (prefetchRef.current === null) {
    prefetchRef.current = createInspectorPrefetch({ load: describePod });
  }
  const prefetch = prefetchRef.current;

  // Only rows of the scope namespace: right after a namespace switch the
  // previous namespace's rows are still displayed for a moment.
  const scoped =
    namespace === null || namespace === ALL_NAMESPACES ? rows : rows.filter((r) => r.namespace === namespace);
  // Latest rows without making row-content changes an effect dependency.
  const rowsRef = useRef(scoped);
  rowsRef.current = scoped;
  const hasRows = scoped.length > 0;

  useEffect(() => {
    if (!enabled || clusterId === null || namespace === null) {
      prefetch.cancel();
      return;
    }
    if (!hasRows) return;
    prefetch.schedule({ clusterId, namespace }, rowsRef.current, count);
  }, [prefetch, enabled, clusterId, namespace, hasRows, count]);

  useEffect(() => () => prefetch.clear(), [prefetch]);

  return prefetch;
}
