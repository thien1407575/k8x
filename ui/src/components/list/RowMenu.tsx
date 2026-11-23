/**
 * CS-35 S6 (35-6): row action menu (ui-ux section 6). STUB; tests: RowMenu.test.tsx. Frozen behaviour:
 * - `role="menu"`, items `role="menuitem"` with `data-testid="row-menu-<action>"`;
 * - Open and Copy name are always enabled; Delete (all kinds), Restart (workloads), Scale
 *   (Deployments, StatefulSets), Cordon/Uncordon (Nodes) depend on RBAC from `access.get`;
 * - `denied` -> `aria-disabled="true"` plus a visible reason `row-menu-reason-<action>`
 *   ("You cannot delete pods in kube-system (RBAC)"); `allowed` and `unknown` -> enabled;
 *   `notApplicable` -> item omitted; a disabled item never calls `onAction`;
 * - focus moves to the first enabled item; Esc calls `onClose`; ArrowDown/ArrowUp move focus.
 * Text only. No IPC of its own: RBAC comes only from the injected `access`.
 */
import type { ReactElement } from "react";
import type { RowAccess } from "../../lib/mutation/rowAccess";
import type { ResourceRef } from "../../lib/mutation/mutation";

export type RowMenuAction = "open" | "copyName" | "restart" | "scale" | "cordon" | "uncordon" | "delete";

export type RowMenuProps = {
  clusterId: string;
  target: ResourceRef;
  access: RowAccess;
  onAction: (action: RowMenuAction) => void;
  onClose: () => void;
};

export default function RowMenu(_props: RowMenuProps): ReactElement {
  throw new Error("cs-35: not implemented");
}
