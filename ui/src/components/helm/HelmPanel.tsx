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
  /** The scope; `null` and `"*"` both mean all namespaces. */
  namespace: string | null;
  /** CS-53 (design §1c): the release selected in the tab target (controlled mode). */
  selected?: ReleaseRef | null;
  /** CS-53: the user picked / closed a release. Controlled mode = `onScope` and `onSelect` given. */
  onSelect?: (ref: ReleaseRef | null) => void;
  /** CS-53: the user re-scoped (`"*"` = all namespaces). */
  onScope?: (namespace: string) => void;
  /** CS-53: namespace the all-namespaces checkbox narrows to; `null` disables the uncheck. */
  narrowTo?: string | null;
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
  selected: selectedProp = null,
  onSelect,
  onScope,
  narrowTo = null,
  api = defaultHelmApi,
  onOpenInEditor,
  safeCluster,
  onOpenClusters,
}: HelmPanelProps): ReactElement {
  const controlled = onScope !== undefined && onSelect !== undefined;
  const [allNs, setAllNs] = useState(false);
  const [localSelected, setLocalSelected] = useState<ReleaseSummary | null>(null);
  const scopeAll = namespace === null || namespace === "*";
  const allNamespaces = controlled ? scopeAll : allNs || scopeAll;
  const listNamespace = allNamespaces ? null : namespace;
  const { result, refresh } = useReleases({ clusterId, namespace: listNamespace, api });

  const setAll = (all: boolean): void => {
    if (!controlled) {
      setAllNs(all);
      return;
    }
    if (all) onScope("*");
    else if (narrowTo !== null) onScope(narrowTo);
  };
  const select = (r: ReleaseSummary | null): void => {
    if (controlled) onSelect(r === null ? null : { namespace: r.namespace, name: r.name });
    else setLocalSelected(r);
  };

  let current: ReleaseSummary | null;
  if (controlled) {
    // The inspector needs the row (revision): resolve the target ref against the list.
    current =
      selectedProp !== null && result.state === "available"
        ? (result.releases.find((r) => same(r, selectedProp)) ?? null)
        : null;
  } else {
    // Prefer the freshest row of the selected release (its revision may have moved).
    current =
      localSelected === null
        ? null
        : result.state === "available"
          ? (result.releases.find((r) => same(r, localSelected)) ?? localSelected)
          : localSelected;
  }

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
          onAllNamespaces={setAll}
          selected={current}
          onSelect={select}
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
              onClose={() => select(null)}
              safeCluster={safeCluster}
              onOpenClusters={onOpenClusters}
            />
          </div>
        )}
      </div>
    </div>
  );
}
