/**
 * Delete… / Scale… / Restart… buttons for one object, RBAC-aware
 * (CS-12-2, Zone C — ui-shell D6). Frozen contract:
 * openspec/changes/cs-12-mutations/design.md §4.4 (pinned by
 * `ResourceActions.test.tsx`); layout/copy from the approved `ui-ux.md` §2.3.
 *
 * Rules (implementer):
 *   - renders one button per `actionsFor(target)` (order delete, scale,
 *     restart); nothing at all when the list is empty;
 *   - calls `checkAccess(clusterId, target)` once per (clusterId, target) —
 *     the check is keyed on the target's FIELD VALUES, so a parent re-render
 *     with a fresh (but equal) target object never re-checks; buttons are
 *     disabled while it is pending;
 *   - `denied` ⇒ disabled + the visible static `accessReason` text (never
 *     hidden silently — D6); `allowed` / `unknown` ⇒ enabled; a rejected
 *     check counts as `unknown`; any `unknown` shows the
 *     `resource-actions-unverified` note;
 *   - a click calls `onAction(kind)`; nothing here mutates anything;
 *   - a late access result for a previous target is ignored (the result is
 *     stored with its own key and only rendered when the key still matches).
 *
 * CS-28 (slice 28-3, Zone C; design §4.2, ui-ux §1): `scope="cluster"`
 * offers Delete… only (`clusterActionsFor`); a protected object renders the
 * button disabled with the static `resource-actions-protected` reason and
 * NEVER checks access (no pending state); a denied delete names verb +
 * resource without a namespace (`accessReason`). Default `"namespaced"`
 * keeps the CS-12 behaviour byte-identical.
 */
import { useEffect, useRef, useState } from "react";
import type { MutationAccess, MutationKind, ResourceRef } from "../../lib/mutation/mutation";
import {
  accessReason,
  actionsFor,
  clusterActionsFor,
  isProtectedClusterObject,
  mutationAccess,
} from "../../lib/mutation/mutation";

export type ResourceActionsProps = {
  clusterId: string;
  target: ResourceRef;
  checkAccess?: typeof mutationAccess;
  /** CS-28: `"cluster"` = cluster-scoped target (Delete… only). Default `"namespaced"`. */
  scope?: "namespaced" | "cluster";
  onAction: (kind: MutationKind) => void;
};

/** Identity of one access check — field values, never object identity.
 * CS-28: the scope is part of the identity (cluster vs namespaced check). */
function checkKey(clusterId: string, target: ResourceRef, scope: "namespaced" | "cluster"): string {
  return [clusterId, scope, target.group, target.version, target.resource, target.namespace ?? "", target.name].join("\u0000");
}

type CheckState = { key: string; access: MutationAccess | null; failed: boolean };

const BUTTON_LABEL: Record<MutationKind, string> = {
  delete: "Delete…",
  scale: "Scale…",
  restart: "Restart…",
};

export default function ResourceActions({
  clusterId,
  target,
  checkAccess = mutationAccess,
  scope = "namespaced",
  onAction,
}: ResourceActionsProps) {
  const clusterScope = scope === "cluster";
  const actions = clusterScope ? clusterActionsFor(target) : actionsFor(target);
  // CS-28 D4: protected objects are refused statically — no access check.
  const protectedObject = clusterScope && isProtectedClusterObject(target);
  const key = checkKey(clusterId, target, scope);
  const [check, setCheck] = useState<CheckState>({ key, access: null, failed: false });
  // Latest props for the effect (which runs on KEY changes only) and a guard
  // so React StrictMode's double effect never sends the same check twice.
  const latest = useRef({ clusterId, target, checkAccess, clusterScope, protectedObject });
  latest.current = { clusterId, target, checkAccess, clusterScope, protectedObject };
  const checkedRef = useRef<string | null>(null);

  useEffect(() => {
    const { clusterId: cid, target: t, checkAccess: fn, clusterScope: cs, protectedObject: prot } = latest.current;
    if (prot) return;
    if ((cs ? clusterActionsFor(t) : actionsFor(t)).length === 0) return;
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
  }, [key]);

  if (actions.length === 0) return null;

  const current = check.key === key ? check : { key, access: null, failed: false };
  const pending = !protectedObject && current.access === null && !current.failed;
  const unverified =
    !protectedObject &&
    (current.failed || (current.access !== null && actions.some((kind) => current.access?.[kind] === "unknown")));

  return (
    <div data-testid="resource-actions" className="flex flex-wrap items-center gap-2">
      {actions.map((kind) => {
        const denied = !protectedObject && current.access !== null && current.access[kind] === "denied";
        const reasonId = `resource-action-${kind}-reason`;
        return (
          <span key={kind} className="inline-flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid={`resource-action-${kind}`}
              disabled={pending || denied || protectedObject}
              aria-describedby={denied ? reasonId : protectedObject ? "resource-actions-protected" : undefined}
              onClick={() => onAction(kind)}
              className="rounded border border-border px-2 py-0.5 text-xs text-muted hover:text-accent disabled:opacity-50"
            >
              {BUTTON_LABEL[kind]}
            </button>
            {denied && (
              <span data-testid={reasonId} id={reasonId} className="text-xs text-err">
                {accessReason(kind, target)}
              </span>
            )}
          </span>
        );
      })}
      {protectedObject && (
        <span data-testid="resource-actions-protected" id="resource-actions-protected" className="text-xs text-muted">
          Protected: k8x does not delete system namespaces or system RBAC objects.
        </span>
      )}
      {pending && (
        <span role="status" className="text-xs text-muted">
          Checking permissions…
        </span>
      )}
      {unverified && (
        <span data-testid="resource-actions-unverified" className="text-xs text-muted">
          Permissions could not be checked — the server decides.
        </span>
      )}
    </div>
  );
}
