/**
 * Destructive-action confirm dialog (ui-shell D5) for delete / scale /
 * rollout restart (CS-12-2, Zone C). Frozen contract:
 * openspec/changes/cs-12-mutations/design.md §4.3 (pinned by
 * `MutationDialog.test.tsx`); layout/copy beyond the pinned ids and strings
 * come from the approved `ui-ux.md`.
 *
 * Rules (implementer):
 *   - delete / restart: `prepare` runs once on mount; scale: only after the
 *     user enters a replica count (0..MAX_SCALE_REPLICAS) and presses Review;
 *   - the dialog shows `planSummary(plan, contextName)` (context, namespace,
 *     kind/name as TEXT) and every `blastRadius(plan)` line;
 *   - `requiredPhrase(action, typedDeleteConfirm)` non-null ⇒ the field
 *     `mutation-confirm-phrase` (label `Type <phrase> to confirm`) is shown and
 *     Confirm stays disabled until the typed text equals the phrase exactly
 *     (case-sensitive, no trimming); `null` ⇒ no field, Confirm only (after
 *     the dry-run). `typedDeleteConfirm` (default true; CS-07 wires the
 *     setting `confirm.typedDelete`) false ⇒ delete needs Confirm only;
 *   - pods (`supportsForceDelete`) with kind "delete": checkbox
 *     `mutation-force` ("Force delete (grace period 0)"); checking/unchecking
 *     runs a NEW prepare with `forceDelete` / `delete` (dry-run first, new
 *     confirm id), Confirm disabled meanwhile; force always needs the phrase
 *     `force delete`, whatever `typedDeleteConfirm` says; no checkbox for
 *     other targets or kinds;
 *   - Confirm calls `execute({ clusterId, confirmId })` exactly once (double
 *     clicks ignored); a successful execute shows `doneText` and calls
 *     `onDone`; an execute error shows the alert and offers "Review again"
 *     (a new prepare — the confirm id was consumed);
 *   - Cancel / Escape close without executing; nothing is sent after unmount;
 *   - never render cluster strings as HTML; no icon library (DECISIONS #36).
 *
 * Stub (`[red]`): renders an empty dialog shell.
 */
import type { MutationDone, MutationKind, ResourceRef } from "../../lib/mutation/mutation";
import { executeMutation, prepareMutation } from "../../lib/mutation/mutation";

export type MutationDialogProps = {
  clusterId: string;
  /** Kube context name of the window (shown as text). */
  contextName: string;
  target: ResourceRef;
  kind: MutationKind;
  /** Delete needs the typed word `delete` (default true). Never affects force delete. */
  typedDeleteConfirm?: boolean;
  prepare?: typeof prepareMutation;
  execute?: typeof executeMutation;
  onClose: () => void;
  onDone?: (done: MutationDone) => void;
};

export default function MutationDialog(props: MutationDialogProps) {
  void props;
  return <div data-testid="mutation-dialog-stub" />;
}
