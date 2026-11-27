/**
 * CS-22-4 (Zone C) — node toolbar actions + the cordon/uncordon confirm
 * dialog. Behaviour: approved ui-ux.md §1/§4/§6 + feature.md §4.3/§5; helpers
 * pinned by `workload.test.ts` (READ-ONLY). Implementer tests:
 * `NodeActions.test.tsx`.
 *
 * Rules (implementer):
 *   - one button per `opsActionsFor(target, unschedulable)` (order Cordon /
 *     Uncordon, Drain); nothing when the list is empty;
 *   - `checkAccess(clusterId, target)` once per target FIELD VALUES (the
 *     ResourceActions pattern); `denied` ⇒ disabled + visible static
 *     `opsAccessReason`; `unknown` / failed ⇒ enabled + unverified note
 *     (fail-open — the server decides);
 *   - mock mode ⇒ buttons disabled with `WORKLOAD_NEEDS_DESKTOP`, no IPC;
 *   - a click only calls `onAction(kind)` — nothing here mutates anything;
 *   - CordonDialog reuses the CS-12 MutationDialog shell (Confirm-only,
 *     no typed phrase — maintainer ruling 2026-11-16).
 */
import { useEffect, useId, useRef, useState, type ReactElement } from "react";
import { isMockMode } from "../../lib/api";
import { SafeReason, SAFE_DISABLED_CLASS, useSafeNudge } from "../mutation/ResourceActions";
import type { MutationDone, executeMutation, prepareMutation } from "../../lib/mutation/mutation";
import MutationDialog from "../mutation/MutationDialog";
import {
  WORKLOAD_NEEDS_DESKTOP,
  cordonSummary,
  nodeTarget,
  opsAccess,
  opsAccessReason,
  opsActionsFor,
  type Access,
  type OpsAccess,
  type OpsKind,
  type ResourceRef,
} from "../../lib/workload/workload";

export type NodeActionsProps = {
  clusterId: string;
  /** Node target (`nodeTarget(name)`); other kinds render nothing. */
  target: ResourceRef;
  /** `spec.unschedulable` from the row; null/undefined (unknown) ⇒ both toggles. */
  unschedulable?: boolean | null;
  checkAccess?: typeof opsAccess;
  onAction: (kind: OpsKind) => void;
  /** CS-37: effective safe flag of this window's cluster. */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (the reason line link). */
  onOpenClusters?: () => void;
};

/** Identity of one access check — field values, never object identity. */
function checkKey(clusterId: string, target: ResourceRef): string {
  return [clusterId, target.group, target.version, target.resource, target.namespace ?? "", target.name].join("\u0000");
}

type CheckState = { key: string; access: OpsAccess | null; failed: boolean };

const BUTTON_LABEL: Record<OpsKind, string> = {
  undo: "Rollout…",
  cordon: "Cordon…",
  uncordon: "Uncordon…",
  drain: "Drain…",
};

/** Uncordon shares the cordon SSAR (`patch nodes` — design §3.3). */
function accessFor(access: OpsAccess, kind: OpsKind): Access {
  return kind === "undo" ? access.undo : kind === "drain" ? access.drain : access.cordon;
}

/** RBAC-aware Cordon… / Uncordon… / Drain… buttons for the selected node. */
export default function NodeActions({
  clusterId,
  target,
  unschedulable,
  checkAccess = opsAccess,
  onAction,
  safeCluster = false,
  onOpenClusters,
}: NodeActionsProps): ReactElement | null {
  const safeReasonId = `${useId()}-safe-reason`;
  const { nudge, live } = useSafeNudge();
  const actions = opsActionsFor(target, unschedulable);
  const mock = isMockMode();
  const key = checkKey(clusterId, target);
  const [check, setCheck] = useState<CheckState>({ key, access: null, failed: false });
  // Latest props for the effect (which runs on KEY changes only) and a guard
  // so React StrictMode's double effect never sends the same check twice.
  const latest = useRef({ clusterId, target, checkAccess });
  latest.current = { clusterId, target, checkAccess };
  const checkedRef = useRef<string | null>(null);

  useEffect(() => {
    const { clusterId: cid, target: t, checkAccess: fn } = latest.current;
    if (mock || opsActionsFor(t).length === 0) return;
    if (checkedRef.current === key) return;
    checkedRef.current = key;
    setCheck({ key, access: null, failed: false });
    fn(cid, t).then(
      (access) => {
        // A result only applies while its target is still the current one.
        setCheck((prev) => (prev.key === key ? { key, access, failed: false } : prev));
      },
      () => {
        setCheck((prev) => (prev.key === key ? { key, access: null, failed: true } : prev));
      },
    );
  }, [key, mock]);

  if (actions.length === 0) return null;

  const current = check.key === key ? check : { key, access: null, failed: false };
  const pending = !mock && current.access === null && !current.failed;
  const unverified =
    !mock &&
    (current.failed || (current.access !== null && actions.some((kind) => accessFor(current.access as OpsAccess, kind) === "unknown")));

  return (
    <div data-testid="node-actions" className="flex flex-wrap items-center gap-2">
      {actions.map((kind) => {
        const denied = !mock && current.access !== null && accessFor(current.access, kind) === "denied";
        const reasonId = `node-action-${kind}-reason`;
        return (
          <span key={kind} className="inline-flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid={`node-action-${kind}`}
              disabled={mock || pending || denied}
              aria-disabled={safeCluster ? true : undefined}
              aria-describedby={safeCluster ? safeReasonId : denied ? reasonId : undefined}
              onClick={() => (safeCluster ? nudge() : onAction(kind))}
              className={`rounded border border-border px-2 py-0.5 text-xs text-muted disabled:opacity-50 ${
                safeCluster ? SAFE_DISABLED_CLASS : "hover:text-accent"
              }`}
            >
              {BUTTON_LABEL[kind]}
            </button>
            {denied && (
              <span data-testid={reasonId} id={reasonId} className="text-xs text-err">
                {opsAccessReason(kind, target)}
              </span>
            )}
          </span>
        );
      })}
      {safeCluster && <SafeReason id={safeReasonId} onOpenClusters={onOpenClusters} />}
      {safeCluster && live}
      {pending && (
        <span role="status" className="text-xs text-muted">
          Checking permissions…
        </span>
      )}
      {unverified && (
        <span data-testid="node-actions-unverified" className="text-xs text-muted">
          Permissions could not be checked — the server decides.
        </span>
      )}
      {mock && (
        <span data-testid="node-actions-mock" className="text-xs text-muted">
          {WORKLOAD_NEEDS_DESKTOP}
        </span>
      )}
    </div>
  );
}

export type CordonDialogProps = {
  clusterId: string;
  /** Kube context name of the window (shown as text). */
  contextName: string;
  node: string;
  kind: "cordon" | "uncordon";
  prepare?: typeof prepareMutation;
  execute?: typeof executeMutation;
  onClose: () => void;
  onDone?: (done: MutationDone) => void;
};

/** Confirm-only cordon / uncordon dialog (ui-ux §4) on the MutationDialog shell. */
export function CordonDialog({
  clusterId,
  contextName,
  node,
  kind,
  prepare,
  execute,
  onClose,
  onDone,
}: CordonDialogProps): ReactElement {
  return (
    <MutationDialog
      clusterId={clusterId}
      contextName={contextName}
      target={nodeTarget(node)}
      ops={{
        action: { type: kind },
        heading: kind === "cordon" ? "Cordon Node" : "Uncordon Node",
        summary: cordonSummary(kind, node, contextName),
        blast:
          kind === "cordon"
            ? ["New pods will not be scheduled on this node", "Pods already running on it are not affected"]
            : ["The node accepts new pods again"],
        done: kind === "cordon" ? `Node ${node} is cordoned.` : `Node ${node} is schedulable again.`,
      }}
      prepare={prepare}
      execute={execute}
      onClose={onClose}
      onDone={onDone}
    />
  );
}
