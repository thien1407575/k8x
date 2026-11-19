/**
 * CS-22-4 (Zone C) — node toolbar actions + the cordon/uncordon confirm
 * dialog. STUB (red): signatures are final; bodies are implemented by slice
 * 22-4. Behaviour: approved ui-ux.md §1/§4/§6 + feature.md §4.3/§5; helpers
 * pinned by `workload.test.ts` (READ-ONLY).
 *
 * Rules (implementer):
 *   - one button per `opsActionsFor(target, unschedulable)` (order Cordon /
 *     Uncordon, Drain); nothing when the list is empty;
 *   - `checkAccess(clusterId, target)` once per target FIELD VALUES (the
 *     ResourceActions pattern); `denied` ⇒ disabled + visible static
 *     `opsAccessReason`; `unknown` / failed ⇒ enabled + unverified note;
 *   - mock mode ⇒ buttons disabled with `WORKLOAD_NEEDS_DESKTOP`, no IPC;
 *   - a click only calls `onAction(kind)` — nothing here mutates anything;
 *   - CordonDialog reuses the CS-12 MutationDialog shell (Confirm-only,
 *     no typed phrase — maintainer ruling 2026-11-16).
 */
import type { ReactElement } from "react";
import type { MutationDone, executeMutation, prepareMutation } from "../../lib/mutation/mutation";
import type { OpsKind, ResourceRef, opsAccess } from "../../lib/workload/workload";

export type NodeActionsProps = {
  clusterId: string;
  /** Node target (`nodeTarget(name)`); other kinds render nothing. */
  target: ResourceRef;
  /** `spec.unschedulable` from the row; null/undefined (unknown) ⇒ both toggles. */
  unschedulable?: boolean | null;
  checkAccess?: typeof opsAccess;
  onAction: (kind: OpsKind) => void;
};

/** RBAC-aware Cordon… / Uncordon… / Drain… buttons for the selected node. */
export default function NodeActions(props: NodeActionsProps): ReactElement | null {
  void props;
  return null;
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
export function CordonDialog(props: CordonDialogProps): ReactElement | null {
  void props;
  return null;
}
