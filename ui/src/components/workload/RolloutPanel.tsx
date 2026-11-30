/**
 * CS-22-4 (Zone C) — docked rollout panel (status badge + revision history +
 * Undo to) and the Rollout… toolbar button. Behaviour: approved ui-ux.md §2
 * + feature.md §4.1/§4.2; helpers pinned by `workload.test.ts` (READ-ONLY).
 * Implementer tests: `RolloutPanel.test.tsx`.
 *
 * Rules (implementer):
 *   - the panel is a READ surface: it opens even when undo is denied; only
 *     the Undo-to buttons gate on `opsAccess.undo` (ui-ux Q1);
 *   - status polls every 2 s while open, pausing while `document.hidden`;
 *     a failed poll keeps the last badge + `(update failed, retrying)`;
 *   - history loads once per target and again on `reloadToken` bumps (after
 *     a successful undo); newest first, ≤ 50 rows, `truncated` note;
 *   - paused Deployment ⇒ the exact ui-ux §2 note + disabled Undo to;
 *   - cluster strings (images, change-cause, names) render as text nodes;
 *   - Esc / X close; mock mode: no panel entry (button disabled with
 *     `WORKLOAD_NEEDS_DESKTOP`).
 */
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactElement } from "react";
import { isMockMode } from "../../lib/api";
import { EMPTY_GLYPH } from "../../lib/table/emptyGlyph";
import { SafeReason, SAFE_DISABLED_CLASS, useSafeNudge } from "../mutation/ResourceActions";
import {
  WORKLOAD_NEEDS_DESKTOP,
  opsAccess,
  opsAccessReason,
  rolloutBadge,
  rolloutHistory,
  rolloutStatus,
  type OpsAccess,
  type ResourceRef,
  type RolloutHistory,
  type RolloutRevision,
  type RolloutStatus,
} from "../../lib/workload/workload";
import { errorText } from "../inspector/InspectorView";
import Icon from "../icons/Icon";

export type RolloutPanelProps = {
  clusterId: string;
  target: ResourceRef;
  onClose: () => void;
  /** Opens the Undo dialog for the chosen history row. */
  onUndo: (revision: RolloutRevision) => void;
  /** Bump to reload the history (App does after a successful undo). */
  reloadToken?: number;
  loadStatus?: typeof rolloutStatus;
  loadHistory?: typeof rolloutHistory;
  checkAccess?: typeof opsAccess;
  /** Status poll interval; default 2000 (design D5). */
  pollMs?: number;
  /** CS-37: effective safe flag of this window's cluster (Undo to is gated). */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (the reason line link). */
  onOpenClusters?: () => void;
};

/** Identity of one panel target — field values, never object identity. */
function checkKey(clusterId: string, target: ResourceRef): string {
  return [clusterId, target.group, target.version, target.resource, target.namespace ?? "", target.name].join("\u0000");
}

type StatusState = { key: string; data: RolloutStatus | null; failed: boolean };
type HistoryState = { key: string; phase: "loading" | "ready" | "error"; data: RolloutHistory | null; error: unknown };
type AccessState = { key: string; access: OpsAccess | null; failed: boolean };

const BADGE_TONE: Record<"ok" | "progress" | "warn" | "muted", string> = {
  ok: "border-ok/40 bg-ok/10 text-ok",
  progress: "border-info/40 bg-info/10 text-info",
  warn: "border-warn/40 bg-warn/10 text-warn",
  muted: "border-border bg-panel2 text-muted",
};

const NEUTRAL_BUTTON = "rounded border border-border bg-panel px-2 py-0.5 text-muted hover:text-fg disabled:opacity-50";

/** `YYYY-MM-DD HH:MM` (UTC) of an RFC 3339 timestamp; `—` when absent/invalid. */
function formatCreated(created: string | null): string {
  if (created === null) return EMPTY_GLYPH;
  const d = new Date(created);
  if (Number.isNaN(d.getTime())) return EMPTY_GLYPH;
  const pad = (n: number): string => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

export default function RolloutPanel({
  clusterId,
  target,
  onClose,
  onUndo,
  reloadToken = 0,
  loadStatus = rolloutStatus,
  loadHistory = rolloutHistory,
  checkAccess = opsAccess,
  pollMs = 2000,
  safeCluster = false,
  onOpenClusters,
}: RolloutPanelProps): ReactElement {
  const safeReasonId = `${useId()}-safe-reason`;
  const { nudge, live } = useSafeNudge();
  const key = checkKey(clusterId, target);
  const [status, setStatus] = useState<StatusState>({ key, data: null, failed: false });
  const [hist, setHist] = useState<HistoryState>({ key, phase: "loading", data: null, error: null });
  const [access, setAccess] = useState<AccessState>({ key, access: null, failed: false });
  const [histRetry, setHistRetry] = useState(0);

  // Latest props for effects that run on KEY changes only; seq guards drop a
  // late result of a superseded target (or after unmount).
  const latest = useRef({ clusterId, target, loadStatus, loadHistory, checkAccess });
  latest.current = { clusterId, target, loadStatus, loadHistory, checkAccess };
  const mountedRef = useRef(true);
  const initKeyRef = useRef<string | null>(null);
  const histKeyRef = useRef<string | null>(null);
  const statusSeq = useRef(0);
  const histSeq = useRef(0);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    rootRef.current?.focus();
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Initial status + access per target (StrictMode-safe: once per key).
  useEffect(() => {
    if (initKeyRef.current === key) return;
    initKeyRef.current = key;
    const { clusterId: cid, target: t, loadStatus: ls, checkAccess: ca } = latest.current;
    setStatus({ key, data: null, failed: false });
    setAccess({ key, access: null, failed: false });
    statusSeq.current += 1;
    const seq = statusSeq.current;
    ls(cid, t).then(
      (data) => {
        if (mountedRef.current && seq === statusSeq.current) setStatus({ key, data, failed: false });
      },
      () => {
        if (mountedRef.current && seq === statusSeq.current) setStatus((prev) => ({ ...prev, failed: true }));
      },
    );
    ca(cid, t).then(
      (a) => {
        setAccess((prev) => (mountedRef.current && prev.key === key ? { key, access: a, failed: false } : prev));
      },
      () => {
        setAccess((prev) => (mountedRef.current && prev.key === key ? { key, access: null, failed: true } : prev));
      },
    );
  }, [key]);

  // History per (target, reloadToken, retry) — once each, StrictMode-safe.
  useEffect(() => {
    const histKey = `${key}|${reloadToken}|${histRetry}`;
    if (histKeyRef.current === histKey) return;
    histKeyRef.current = histKey;
    const { clusterId: cid, target: t, loadHistory: lh } = latest.current;
    setHist({ key, phase: "loading", data: null, error: null });
    histSeq.current += 1;
    const seq = histSeq.current;
    lh(cid, t).then(
      (data) => {
        if (mountedRef.current && seq === histSeq.current) setHist({ key, phase: "ready", data, error: null });
      },
      (error: unknown) => {
        if (mountedRef.current && seq === histSeq.current) setHist({ key, phase: "error", data: null, error });
      },
    );
  }, [key, reloadToken, histRetry]);

  // Status poll (design D5): every pollMs while open; pauses while hidden.
  useEffect(() => {
    const id = setInterval(() => {
      if (document.hidden) return;
      const { clusterId: cid, target: t, loadStatus: ls } = latest.current;
      statusSeq.current += 1;
      const seq = statusSeq.current;
      ls(cid, t).then(
        (data) => {
          if (mountedRef.current && seq === statusSeq.current) setStatus({ key, data, failed: false });
        },
        () => {
          if (mountedRef.current && seq === statusSeq.current) setStatus((prev) => ({ ...prev, failed: true }));
        },
      );
    }, pollMs);
    return () => clearInterval(id);
  }, [key, pollMs]);

  const curStatus = status.key === key ? status : { key, data: null, failed: false };
  const curHist = hist.key === key ? hist : { key, phase: "loading" as const, data: null, error: null };
  const curAccess = access.key === key ? access : { key, access: null, failed: false };

  const badge = curStatus.data !== null ? rolloutBadge(curStatus.data) : null;
  const paused = target.resource === "deployments" && curStatus.data?.phase === "paused";
  const undoDenied = curAccess.access !== null && curAccess.access.undo === "denied";
  const accessPending = curAccess.access === null && !curAccess.failed;
  const undoDisabled = paused || undoDenied || accessPending;

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      ref={rootRef}
      data-testid="rollout-panel"
      tabIndex={-1}
      onKeyDown={onKeyDown}
      aria-label={`Rollout of ${target.name}`}
      className="flex h-full flex-col gap-3 overflow-y-auto border-l border-border bg-panel p-3 text-xs outline-none"
    >
      <div className="flex items-center gap-2">
        <span className="font-semibold text-faint">ROLLOUT</span>
        <span className="mono break-words text-fg [overflow-wrap:anywhere]">{target.name}</span>
        <button
          type="button"
          data-testid="rollout-close"
          aria-label="Close rollout panel"
          onClick={onClose}
          className="ml-auto rounded border border-border px-1.5 py-0.5 text-muted hover:text-fg"
        >
          <Icon name="close" />
        </button>
      </div>

      <section aria-label="Rollout status" className="flex flex-col gap-1">
        <h3 className="font-semibold text-faint">STATUS</h3>
        <div className="flex flex-wrap items-center gap-2">
          {badge !== null && (
            <span data-testid="rollout-badge" className={`rounded border px-2 py-0.5 ${BADGE_TONE[badge.tone]}`}>
              {badge.label}
            </span>
          )}
          {curStatus.failed && (
            <span data-testid="rollout-status-failed" className="text-faint">
              (update failed, retrying)
            </span>
          )}
        </div>
        {paused && (
          <p data-testid="rollout-paused-note" className="text-warn">
            Deployment is paused. Resume it outside k8x before undoing (pause and resume are not part of k8x yet).
          </p>
        )}
      </section>

      <section
        data-testid="rollout-history"
        aria-label="Revision history"
        aria-busy={curHist.phase === "loading"}
        className="flex flex-col gap-2"
      >
        <h3 className="font-semibold text-faint">HISTORY</h3>
        {safeCluster && <SafeReason id={safeReasonId} onOpenClusters={onOpenClusters} />}
        {safeCluster && live}
        {undoDenied && (
          <p id="rollout-undo-denied" data-testid="rollout-undo-denied" className="text-err">
            {opsAccessReason("undo", target)}
          </p>
        )}
        {curHist.phase === "loading" && (
          <div data-testid="rollout-history-skeleton" aria-hidden="true" className="flex flex-col gap-2">
            <div className="h-4 rounded bg-panel2" />
            <div className="h-4 rounded bg-panel2" />
            <div className="h-4 rounded bg-panel2" />
          </div>
        )}
        {curHist.phase === "error" && (
          <div data-testid="rollout-history-error" role="alert" className="rounded border border-err/40 bg-err/10 p-2">
            <p className="font-medium text-err">Could not load the revision history.</p>
            <p className="mt-1 break-words text-muted [overflow-wrap:anywhere]">{errorText(curHist.error)}</p>
            <button
              type="button"
              data-testid="rollout-history-retry"
              onClick={() => setHistRetry((n) => n + 1)}
              className={`mt-2 ${NEUTRAL_BUTTON}`}
            >
              Retry
            </button>
          </div>
        )}
        {curHist.phase === "ready" && curHist.data !== null && curHist.data.revisions.length === 0 && (
          <p data-testid="rollout-history-empty" className="text-muted">
            No revisions found.
          </p>
        )}
        {curHist.phase === "ready" && curHist.data !== null && curHist.data.revisions.length > 0 && (
          <table className="w-full text-left">
            <thead>
              <tr className="text-faint">
                <th className="pr-2 font-medium">Rev</th>
                <th className="pr-2 font-medium">Created</th>
                <th className="pr-2 font-medium">Images</th>
                <th className="pr-2 font-medium">Change cause</th>
                <th className="font-medium">Action</th>
              </tr>
            </thead>
            <tbody>
              {curHist.data.revisions.map((rev) => (
                <tr key={rev.revision} className="border-t border-border align-top">
                  <td className="mono pr-2 text-fg">#{rev.revision}</td>
                  <td className="pr-2 text-muted">{formatCreated(rev.created)}</td>
                  <td className="mono pr-2 text-muted">
                    {rev.images.map((img, i) => (
                      <div key={`${img}-${i}`} className="break-words [overflow-wrap:anywhere]">
                        {img}
                      </div>
                    ))}
                  </td>
                  <td className="break-words pr-2 text-muted [overflow-wrap:anywhere]">
                    {rev.changeCause !== null && rev.changeCause !== "" ? rev.changeCause : EMPTY_GLYPH}
                  </td>
                  <td>
                    {rev.current ? (
                      <span data-testid={`rollout-current-${rev.revision}`} className="text-faint">
                        Current
                      </span>
                    ) : (
                      <button
                        type="button"
                        data-testid={`rollout-undo-${rev.revision}`}
                        aria-label={`Undo to revision ${rev.revision}${paused ? " (Deployment is paused)" : ""}`}
                        aria-describedby={safeCluster ? safeReasonId : undoDenied ? "rollout-undo-denied" : undefined}
                        disabled={undoDisabled}
                        aria-disabled={safeCluster ? true : undefined}
                        onClick={() => (safeCluster ? nudge() : onUndo(rev))}
                        className={`${NEUTRAL_BUTTON} ${safeCluster ? SAFE_DISABLED_CLASS : ""}`}
                      >
                        Undo to
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {curHist.phase === "ready" && curHist.data !== null && curHist.data.truncated && (
          <p data-testid="rollout-truncated" className="text-muted">
            Showing the newest 50 revisions.
          </p>
        )}
        <p data-testid="rollout-footnote" className="text-faint">
          Newest first, up to 50 revisions. Updates every {pollMs / 1000} s while this panel is open.
        </p>
      </section>
    </div>
  );
}

export type RolloutButtonProps = {
  onClick: () => void;
  /** CS-37: effective safe flag of this window's cluster. */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (the reason line link). */
  onOpenClusters?: () => void;
};

/** Toolbar entry `Rollout…` — enabled regardless of undo access (a read). */
export function RolloutButton({ onClick, safeCluster = false, onOpenClusters }: RolloutButtonProps): ReactElement {
  const mock = isMockMode();
  const safeReasonId = `${useId()}-safe-reason`;
  const { nudge, live } = useSafeNudge();
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      <button
        type="button"
        data-testid="rollout-open"
        disabled={mock}
        aria-disabled={safeCluster ? true : undefined}
        aria-describedby={safeCluster ? safeReasonId : undefined}
        onClick={safeCluster ? nudge : onClick}
        className={`rounded border border-border px-2 py-0.5 text-xs text-muted disabled:opacity-50 ${
          safeCluster ? SAFE_DISABLED_CLASS : "hover:text-accent"
        }`}
      >
        Rollout…
      </button>
      {safeCluster && <SafeReason id={safeReasonId} onOpenClusters={onOpenClusters} />}
      {safeCluster && live}
      {mock && (
        <span data-testid="rollout-open-mock" className="text-xs text-muted">
          {WORKLOAD_NEEDS_DESKTOP}
        </span>
      )}
    </span>
  );
}
