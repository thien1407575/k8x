/**
 * CS-33 slice 33-3a — release inspector: header (name, namespace, revision),
 * Values / Manifest / History tabs and the Uninstall action (ui-ux.md §3/§5/§6;
 * NIT-9 serialized reads). Default tab = Values; only the ACTIVE tab loads
 * (`useReleaseDetail`), so the per-window helm read cap is never exceeded.
 */
import { useId, useState, type ReactElement } from "react";
import { SAFE_DISABLED_CLASS, SafeReason, useSafeNudge } from "../mutation/ResourceActions";
import type { ReleaseSummary } from "../../lib/bindings";
import type { HelmApi } from "../../lib/helm/helm";
import { useReleaseDetail, type DetailTab } from "../../lib/helm/useReleaseDetail";
import Icon from "../icons/Icon";
import HistoryTable from "./HistoryTable";
import ManifestDocs from "./ManifestDocs";
import RollbackDialog from "./RollbackDialog";
import ValuesView from "./ValuesView";

export type ReleaseInspectorProps = {
  clusterId: string;
  release: ReleaseSummary;
  api?: Pick<HelmApi, "history" | "values" | "manifest" | "prepare" | "execute">;
  /** Forwarded to ManifestDocs. */
  onOpenInEditor?: (text: string) => void;
  /** After a succeeded rollback / uninstall. */
  onChanged?: () => void;
  onClose?: () => void;
  /** CS-37 (37-3b): safe cluster ⇒ Uninstall / Rollback disabled with the reason. */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (reason line link). */
  onOpenClusters?: () => void;
};

const TABS: readonly { id: DetailTab; label: string }[] = [
  { id: "values", label: "Values" },
  { id: "manifest", label: "Manifest" },
  { id: "history", label: "History" },
];

type DialogState = { action: "rollback"; revision: number } | { action: "uninstall" } | null;

export default function ReleaseInspector({
  clusterId,
  release,
  api,
  onOpenInEditor,
  onChanged,
  onClose,
  safeCluster = false,
  onOpenClusters,
}: ReleaseInspectorProps): ReactElement {
  const safeReasonId = useId();
  const { nudge, live } = useSafeNudge();
  const [tab, setTab] = useState<DetailTab>("values");
  const [dialog, setDialog] = useState<DialogState>(null);
  const ref = { namespace: release.namespace, name: release.name };
  const detail = useReleaseDetail({ clusterId, release: ref, revision: null, tab, api });

  return (
    <section data-testid="helm-inspector" aria-label="Release inspector" className="flex min-h-0 flex-1 flex-col">
      <header className="flex items-center justify-between gap-2 border-b border-border px-2 py-1">
        <h2 data-testid="helm-inspector-title" className="truncate text-sm font-medium text-fg" title={release.name}>
          {`${release.name} (${release.namespace}) rev ${release.revision}`}
        </h2>
        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="helm-uninstall"
            aria-disabled={safeCluster ? true : undefined}
            aria-describedby={safeCluster ? safeReasonId : undefined}
            onClick={() => (safeCluster ? nudge() : setDialog({ action: "uninstall" }))}
            className={`rounded border border-err/40 bg-err/10 px-2 py-0.5 text-err ${
              safeCluster ? SAFE_DISABLED_CLASS : "hover:bg-err/20"
            }`}
          >
            Uninstall…
          </button>
          {onClose !== undefined && (
            <button
              type="button"
              data-testid="helm-inspector-close"
              aria-label="Close inspector"
              onClick={onClose}
              className="rounded px-1 text-muted hover:text-fg"
            >
              <Icon name="close" />
            </button>
          )}
        </div>
      </header>
      {safeCluster && (
        <div className="border-b border-border px-2 py-1">
          <SafeReason id={safeReasonId} onOpenClusters={onOpenClusters} />
          {live}
        </div>
      )}
      <div role="tablist" aria-label="Release details" className="flex gap-1 border-b border-border px-2">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`helm-tab-${t.id}`}
            data-testid={`helm-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="helm-tabpanel"
            onClick={() => setTab(t.id)}
            className={`px-2 py-1 text-sm ${tab === t.id ? "border-b-2 border-accent text-fg" : "text-muted hover:text-fg"}`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div
        role="tabpanel"
        id="helm-tabpanel"
        data-testid="helm-tabpanel"
        aria-labelledby={`helm-tab-${tab}`}
        className="min-h-0 flex-1 overflow-auto"
      >
        {tab === "values" && <ValuesView slot={detail.values} onRetry={() => detail.retry("values")} />}
        {tab === "manifest" && (
          <ManifestDocs slot={detail.manifest} onRetry={() => detail.retry("manifest")} onOpenInEditor={onOpenInEditor} />
        )}
        {tab === "history" && (
          <HistoryTable
            slot={detail.history}
            current={release.revision}
            onRollback={(revision) => setDialog({ action: "rollback", revision })}
            onRetry={() => detail.retry("history")}
            safe={safeCluster ? { reasonId: safeReasonId, onBlocked: nudge } : undefined}
          />
        )}
      </div>
      {dialog !== null && !safeCluster && (
        <RollbackDialog
          key={dialog.action === "rollback" ? `rollback-${dialog.revision}` : "uninstall"}
          clusterId={clusterId}
          action={dialog.action}
          release={ref}
          revision={dialog.action === "rollback" ? dialog.revision : undefined}
          api={api}
          onClose={() => setDialog(null)}
          onDone={onChanged}
        />
      )}
    </section>
  );
}
