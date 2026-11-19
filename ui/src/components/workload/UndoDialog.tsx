/**
 * CS-22-4 (Zone C) — Confirm-only rollout undo dialog on the CS-12
 * MutationDialog shell. Behaviour: approved ui-ux.md §3/§6 + feature.md
 * §4.2; `undoSummary` pinned by `workload.test.ts` (READ-ONLY). Implementer
 * tests: `UndoDialog.test.tsx`.
 *
 * Rules (implementer):
 *   - prepare once on mount with `{ type: "undo", revision }` (the revision
 *     is chosen from a history row — never resolved by the backend);
 *   - heading `Undo Rollout`, summary `undoSummary(...)`, the three ui-ux §3
 *     blast lines, done `Rollout of {name} to revision {n} started.`;
 *   - no typed phrase, no checkbox (maintainer ruling 2026-11-16);
 *   - same phase machine / testids as MutationDialog (extend, do not fork).
 */
import type { ReactElement } from "react";
import type { MutationDone, executeMutation, prepareMutation } from "../../lib/mutation/mutation";
import MutationDialog from "../mutation/MutationDialog";
import { undoSummary, type ResourceRef, type RolloutRevision } from "../../lib/workload/workload";

export type UndoDialogProps = {
  clusterId: string;
  /** Kube context name of the window (shown as text). */
  contextName: string;
  target: ResourceRef;
  /** Display kind, e.g. `Deployment` (from the table / discovery). */
  kindLabel: string;
  /** The history row the user chose (never the current one). */
  revision: RolloutRevision;
  prepare?: typeof prepareMutation;
  execute?: typeof executeMutation;
  onClose: () => void;
  onDone?: (done: MutationDone) => void;
};

export default function UndoDialog({
  clusterId,
  contextName,
  target,
  kindLabel,
  revision,
  prepare,
  execute,
  onClose,
  onDone,
}: UndoDialogProps): ReactElement {
  return (
    <MutationDialog
      clusterId={clusterId}
      contextName={contextName}
      target={target}
      ops={{
        action: { type: "undo", revision: revision.revision },
        heading: "Undo Rollout",
        summary: undoSummary(target, kindLabel, revision, contextName),
        blast: [
          `The pod template is replaced with the one from revision ${revision.revision}; a new rollout starts and pods are replaced one by one`,
          "Replica count and other settings are not changed",
          "An autoscaler or GitOps tool may change it back",
        ],
        done: `Rollout of ${target.name} to revision ${revision.revision} started.`,
      }}
      prepare={prepare}
      execute={execute}
      onClose={onClose}
      onDone={onDone}
    />
  );
}
