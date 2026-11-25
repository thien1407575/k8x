/**
 * CS-33 slice 33-3c - "Apply documents": a multi-document YAML text, a dry-run
 * and a single-use "Apply all". v1 editor is a plain <textarea> holding the
 * user's own text (a Monaco wrapper may come later and must keep the test ids).
 * The cluster is the window's own (DECISIONS #34); no Storage use; every
 * document field is rendered as text.
 */
import { useEffect, useId, useRef, type ReactElement } from "react";
import { SAFE_DISABLED_CLASS, SafeReason, useSafeNudge } from "../mutation/ResourceActions";
import { applyLabel, gateReason } from "../../lib/multidoc/docs";
import { defaultBatchApi, useBatch, type BatchApi } from "../../lib/multidoc/useBatch";
import IconButton from "../icons/IconButton";
import DocumentList from "./DocumentList";
import DocumentResult from "./DocumentResult";

export interface ApplyDocumentsProps {
  clusterId: string;
  context: string;
  namespace: string;
  /** e.g. from ManifestDocs "Open in editor". */
  initialText?: string;
  api?: BatchApi;
  onClose?: () => void;
  /** True while an apply is in flight (the host disables its Back button). */
  onApplyingChange?: (applying: boolean) => void;
  /** CS-37 (37-3b): this window's cluster is safe ⇒ Dry-run / Apply disabled with the reason. */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (reason line link). */
  onOpenClusters?: () => void;
}

const BTN = "rounded border border-border px-2 py-0.5 text-fg hover:text-accent disabled:opacity-50";

export default function ApplyDocuments({
  clusterId,
  context,
  namespace,
  initialText,
  api = defaultBatchApi,
  onClose,
  onApplyingChange,
  safeCluster = false,
  onOpenClusters,
}: ApplyDocumentsProps): ReactElement {
  const safeReasonId = useId();
  const { nudge, live } = useSafeNudge();
  const { text, setText, state, dryRun, apply, canApply } = useBatch({
    clusterId,
    defaultNamespace: namespace,
    initialText,
    api,
  });
  const applying = state.phase === "applying";
  const onApplyingRef = useRef(onApplyingChange);
  onApplyingRef.current = onApplyingChange;
  useEffect(() => {
    onApplyingRef.current?.(applying);
    return () => onApplyingRef.current?.(false);
  }, [applying]);
  const blank = text.trim() === "";
  const busy = state.phase === "dryRunning" || state.phase === "applying";
  const dry = state.phase === "ready" ? state.dry : null;
  const gate = dry === null ? null : gateReason(dry);
  const hasConflict = dry !== null && dry.documents.some((d) => d.outcome.state === "conflict");

  return (
    <div data-testid="apply-docs" className="flex min-h-0 flex-1 flex-col">
      <div data-testid="apply-docs-banner" className="flex items-center justify-between gap-2 border-b border-border bg-bg2 px-2 py-1 text-sm text-muted">
        <span className="min-w-0 truncate">{`Apply documents — ${context} · default namespace ${namespace}`}</span>
        <span className="flex shrink-0 items-center gap-2 text-xs">
          <button
            type="button"
            data-testid="apply-docs-dryrun"
            disabled={!safeCluster && (blank || busy)}
            aria-disabled={safeCluster ? true : undefined}
            aria-describedby={safeCluster ? safeReasonId : undefined}
            onClick={() => (safeCluster ? nudge() : dryRun())}
            className={`${BTN} ${safeCluster ? SAFE_DISABLED_CLASS : ""}`}
          >
            Dry-run
          </button>
          <button
            type="button"
            data-testid="apply-docs-apply"
            disabled={!safeCluster && !canApply}
            aria-disabled={safeCluster ? true : undefined}
            aria-describedby={safeCluster ? safeReasonId : undefined}
            onClick={safeCluster ? nudge : apply}
            className={`${BTN} ${safeCluster ? SAFE_DISABLED_CLASS : ""}`}
          >
            {dry !== null ? applyLabel(dry) : "Apply all"}
          </button>
          {onClose !== undefined && (
            <IconButton icon="close" label="Close" data-testid="apply-docs-close" onClick={onClose} />
          )}
        </span>
      </div>
      {safeCluster && (
        <div className="border-b border-border px-2 py-1">
          <SafeReason id={safeReasonId} onOpenClusters={onOpenClusters} />
          {live}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <div className="flex min-w-0 flex-1 flex-col border-r border-border">
          <textarea
            data-testid="apply-docs-text"
            aria-label="YAML documents"
            value={text}
            readOnly={busy}
            spellCheck={false}
            autoComplete="off"
            onChange={(e) => setText(e.target.value)}
            className="mono min-h-0 flex-1 resize-none bg-panel p-2 text-xs text-fg outline-none"
          />
          {blank && (
            <p data-testid="apply-docs-empty" className="px-2 py-1 text-xs text-muted">
              Paste one or more YAML documents separated by `---`.
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col overflow-auto">
          {busy && (
            <p data-testid="apply-docs-loading" role="status" aria-busy="true" className="px-2 py-1 text-xs text-muted">
              {state.phase === "applying" ? "Applying…" : "Running dry-run…"}
            </p>
          )}
          {state.phase === "stale" && (
            <p data-testid="apply-docs-stale" role="status" className="px-2 py-1 text-xs text-warn">
              Text changed — dry-run again
            </p>
          )}
          {state.phase === "error" && (
            <p data-testid="apply-docs-error" role="alert" className="m-2 rounded border border-err/40 bg-err/10 px-2 py-1 text-xs text-err">
              {state.message}
            </p>
          )}
          {dry !== null && (
            <>
              <DocumentList documents={dry.documents} />
              {gate !== null && (
                <p data-testid="apply-docs-gate" className="px-2 py-1 text-xs text-warn">
                  {gate}
                </p>
              )}
              {hasConflict && (
                <div className="px-2 py-1">
                  <button type="button" data-testid="apply-docs-force" disabled={busy} onClick={() => dryRun(true)} className={`${BTN} text-xs`}>
                    Dry-run again overriding field owners
                  </button>
                </div>
              )}
            </>
          )}
          {state.phase === "done" && <DocumentResult result={state.result} />}
        </div>
      </div>
    </div>
  );
}
