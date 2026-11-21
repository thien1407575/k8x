/**
 * InspectorHistory (CS-32 slice 32-3) — the "History" section of the pod
 * Inspector (Prometheus history + CPU throttling), mounted by `InspectorView`
 * directly below `InspectorUsage` for pods only.
 *
 * STUB (red): props FROZEN, body placeholder. Contract — tests
 * `InspectorHistory.test.tsx`, `InspectorView.history.test.tsx` and
 * openspec/changes/cs-32-metrics/ui-ux.md §4-§7 (test ids are listed in the
 * header of `InspectorHistory.test.tsx`). InspectorView passes `containers`
 * from the describe snapshot (`cpuLimitMillis(c.resources.limits)`),
 * `reloadToken = loadTick`; the loaders default to `prometheusDiscover` /
 * `podHistory` of `lib/api`.
 */
import type { PromDiscovery } from "../../lib/api";
import type { LoadHistory } from "../../lib/metrics/useHistory";

export type LoadDiscover = (clusterId: string) => Promise<PromDiscovery>;

export type InspectorHistoryProps = {
  clusterId: string;
  namespace: string;
  pod: string;
  /** Per container CPU limit in millicores (`null` = no limit). */
  containers: ReadonlyArray<{ name: string; cpuLimitMillis: number | null }>;
  /** Bumped by the InspectorView Refresh -> manual history refresh. */
  reloadToken: number;
  loadDiscover?: LoadDiscover;
  loadHistory?: LoadHistory;
  /** Clipboard writer; default `copyText` of `lib/clipboard`. */
  copy?: (text: string) => Promise<void>;
};

export default function InspectorHistory(_props: InspectorHistoryProps) {
  return null;
}
