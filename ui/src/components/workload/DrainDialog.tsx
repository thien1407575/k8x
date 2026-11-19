/**
 * CS-22-5 (Zone C) — the node drain dialog: options + preparing → preview
 * (blocked / evict / skipped groups, PDB summary) → progress (Channel events,
 * Cancel drain) → summary / error. STUB (red): signatures are final; bodies
 * are implemented by slice 22-5. Behaviour: approved ui-ux.md §5/§6 +
 * feature.md §4.4/§5; helpers pinned by `workload.test.ts` (READ-ONLY).
 * Implementer tests: `DrainDialog.test.tsx`.
 *
 * Rules (implementer):
 *   - Confirm-only (maintainer ruling 2026-11-16) — no typed phrase, with or
 *     without the risk options; both checkboxes default OFF;
 *   - prepare runs at once with defaults; every option change (checkbox, or
 *     budget commit on blur/Enter) runs a NEW prepare (new drain id); Confirm
 *     disabled meanwhile; a blocked plan has no ticket ⇒ Drain disabled;
 *   - execute sends exactly `{ clusterId, drainId }`; progress comes from the
 *     Channel events; Cancel drain is live during the run (no confirm step);
 *     Esc does NOT close a running drain (hint instead);
 *   - the node stays cordoned in every outcome — the summary says so;
 *   - cluster strings (pod/ns names) render as text nodes only.
 */
import type { ReactElement } from "react";
import type { cancelDrain, executeDrain, prepareDrain } from "../../lib/workload/workload";

export type DrainDialogProps = {
  clusterId: string;
  /** Kube context name of the window (shown as text). */
  contextName: string;
  node: string;
  /** Cluster display name / server host the window already knows (ui-ux
   *  Q13); null/absent ⇒ the context block drops the Cluster row. */
  clusterName?: string | null;
  prepare?: typeof prepareDrain;
  execute?: typeof executeDrain;
  cancel?: typeof cancelDrain;
  onClose: () => void;
  /** Summary phase: close this dialog and open the uncordon dialog (Q11). */
  onUncordon: () => void;
};

export default function DrainDialog(props: DrainDialogProps): ReactElement | null {
  void props;
  return null;
}
