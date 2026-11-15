/**
 * Delete… / Scale… / Restart… buttons for one object, RBAC-aware
 * (CS-12-2, Zone C — ui-shell D6). Frozen contract:
 * openspec/changes/cs-12-mutations/design.md §4.4 (pinned by
 * `ResourceActions.test.tsx`).
 *
 * Rules (implementer):
 *   - renders one button per `actionsFor(target)` (order delete, scale,
 *     restart); nothing at all when the list is empty;
 *   - calls `checkAccess(clusterId, target)` once per (clusterId, target);
 *     buttons are disabled while it is pending;
 *   - `denied` ⇒ disabled + the visible static `accessReason` text (never
 *     hidden silently — D6); `allowed` / `unknown` ⇒ enabled; a rejected
 *     check counts as `unknown`; any `unknown` shows the
 *     `resource-actions-unverified` note;
 *   - a click calls `onAction(kind)`; nothing here mutates anything;
 *   - a late access result for a previous target is ignored.
 *
 * Stub (`[red]`): renders nothing.
 */
import type { MutationKind, ResourceRef } from "../../lib/mutation/mutation";
import { mutationAccess } from "../../lib/mutation/mutation";

export type ResourceActionsProps = {
  clusterId: string;
  target: ResourceRef;
  checkAccess?: typeof mutationAccess;
  onAction: (kind: MutationKind) => void;
};

export default function ResourceActions(props: ResourceActionsProps) {
  void props;
  return null;
}
