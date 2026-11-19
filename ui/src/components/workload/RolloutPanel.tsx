/**
 * CS-22-4 (Zone C) — docked rollout panel (status badge + revision history +
 * Undo to) and the Rollout… toolbar button. STUB (red): signatures are
 * final; bodies are implemented by slice 22-4. Behaviour: approved ui-ux.md
 * §2 + feature.md §4.1/§4.2; helpers pinned by `workload.test.ts` (READ-ONLY).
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
import type { ReactElement } from "react";
import type { OpsAccess, ResourceRef, RolloutHistory, RolloutRevision, RolloutStatus, opsAccess, rolloutHistory, rolloutStatus } from "../../lib/workload/workload";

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
};

export default function RolloutPanel(props: RolloutPanelProps): ReactElement | null {
  void props;
  return null;
}

export type RolloutButtonProps = {
  onClick: () => void;
};

/** Toolbar entry `Rollout…` — enabled regardless of undo access (a read). */
export function RolloutButton(props: RolloutButtonProps): ReactElement | null {
  void props;
  return null;
}

// Re-export the wire types the panel renders (convenience for App wiring).
export type { OpsAccess, RolloutHistory, RolloutStatus };
