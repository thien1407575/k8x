/**
 * CS-33 slice 33-3a — the Helm releases tab in `main` (ui-ux.md §1). Cluster
 * banner, releases table and, beside it, the inspector of the selected
 * release. A succeeded rollback / uninstall re-lists. No Storage use; a window
 * never switches context (DECISIONS #34), the cluster is the window's own.
 */
import { useState, type ReactElement } from "react";
import type { ReleaseRef } from "../../lib/api";
import type { ReleaseSummary } from "../../lib/bindings";
import { defaultHelmApi, type HelmApi } from "../../lib/helm/helm";
import { useReleases } from "../../lib/helm/useReleases";
import ReleaseInspector from "./ReleaseInspector";
import ReleasesTable from "./ReleasesTable";

export type HelmPanelProps = {
  clusterId: string;
  /** The window's pinned kube context (banner). */
  context: string;
  /** The namespace picker's value; `null` = all. */
  namespace: string | null;
  api?: HelmApi;
  onOpenInEditor?: (text: string) => void;
  /** CS-37 (37-3b): safe cluster ⇒ mutation buttons disabled with the reason. */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (reason line link). */
  onOpenClusters?: () => void;
};

const same = (a: ReleaseRef, b: ReleaseRef): boolean => a.namespace === b.namespace && a.name === b.name;

export default function HelmPanel({
  clusterId,
  context,
  namespace,
  api = defaultHelmApi,
  onOpenInEditor,
  safeCluster,
  onOpenClusters,
}: HelmPanelProps): ReactElement {
  const [allNs, setAllNs] = useState(false);
  const [selected, setSelected] = useState<ReleaseSummary | null>(null);
  const allNamespaces = allNs || namespace === null;
  const { result, refresh } = useReleases({ clusterId, namespace: allNamespaces ? null : namespace, api });

  // Prefer the freshest row of the selected release (its revision may have moved).
  const current =
    selected === null
      ? null
      : result.state === "available"
        ? (result.releases.find((r) => same(r, selected)) ?? selected)
        : selected;

  return (
    <div data-testid="helm-panel" className="flex min-h-0 flex-1 flex-col">
      <div data-testid="helm-panel-banner" className="border-b border-border bg-bg2 px-2 py-1 text-sm text-muted">
        {`Helm releases — ${context}`}
      </div>
      <div className="flex min-h-0 flex-1">
        <ReleasesTable
          result={result}
          namespace={namespace}
          allNamespaces={allNamespaces}
          onAllNamespaces={setAllNs}
          selected={current}
          onSelect={setSelected}
          onRefresh={refresh}
        />
        {current !== null && (
          <div className="flex w-120 min-w-0 shrink-0 border-l border-border">
            <ReleaseInspector
              key={`${current.namespace}/${current.name}`}
              clusterId={clusterId}
              release={current}
              api={api}
              onOpenInEditor={onOpenInEditor}
              onChanged={refresh}
              onClose={() => setSelected(null)}
              safeCluster={safeCluster}
              onOpenClusters={onOpenClusters}
            />
          </div>
        )}
      </div>
    </div>
  );
}
