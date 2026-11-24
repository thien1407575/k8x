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
import { useCallback, useEffect, useId, useRef, useState, type ReactElement } from "react";
import { SAFE_ANNOUNCE, SAFE_REASON } from "../../lib/safeCluster/writeGate";
import type { MutationAccess, MutationKind, ResourceRef } from "../../lib/mutation/mutation";
import {
  accessReason,
  actionsFor,
  clusterActionsFor,
  isProtectedClusterObject,
  mutationAccess,
} from "../../lib/mutation/mutation";

const SAFE_LINK = "Settings › Clusters";

/** Class added to a write control that is disabled by the safe cluster gate (dashed border, ui-ux §2(c)). */
export const SAFE_DISABLED_CLASS = "cursor-not-allowed border-dashed opacity-60";

/**
 * CS-37 (37-3b): the ONE reason line next to a write control that a safe
 * cluster disables (ui-ux §2(c)). `SAFE_REASON` verbatim; "Settings › Clusters"
 * is a link-styled button that opens Settings › Clusters. Controls point at it
 * with `aria-describedby={id}`.
 */
export function SafeReason({ id, onOpenClusters }: { id?: string; onOpenClusters?: () => void }): ReactElement {
  const at = SAFE_REASON.indexOf(SAFE_LINK);
  const head = at < 0 ? SAFE_REASON : SAFE_REASON.slice(0, at);
  return (
    <span id={id} data-testid="safe-reason" className="inline-flex flex-wrap items-center gap-1 text-xs text-muted">
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="12"
        height="12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="shrink-0 text-info"
      >
        <rect x="3" y="7" width="10" height="7" rx="1.5" />
        <path d="M5.5 7V5a2.5 2.5 0 015 0v2" />
      </svg>
      <span>
        {head}
        {at >= 0 &&
          (onOpenClusters !== undefined ? (
            <button
              type="button"
              data-testid="safe-reason-link"
              onClick={onOpenClusters}
              className="text-accent underline hover:text-fg"
            >
              {SAFE_LINK}
            </button>
          ) : (
            SAFE_LINK
          ))}
      </span>
    </span>
  );
}

/**
 * Activating a safe-disabled control does nothing except announce
 * "Safe cluster: read-only." in a polite live region (ui-ux §2(c), no toast).
 * Render `live` once next to the controls; call `nudge()` from their onClick.
 */
export function useSafeNudge(): { nudge: () => void; live: ReactElement } {
  const [n, setN] = useState(0);
  const nudge = useCallback(() => setN((v) => v + 1), []);
  const live = (
    <span role="status" aria-live="polite" className="sr-only">
      {n > 0 && <span key={n}>{SAFE_ANNOUNCE}</span>}
    </span>
  );
  return { nudge, live };
}

export type ResourceActionsProps = {
  /** CS-37: effective safe flag of this window's cluster (App's `windowSafe`). */
  safeCluster?: boolean;
  /** CS-37: opens Settings › Clusters (the reason line link). */
  onOpenClusters?: () => void;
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
  safeCluster = false,
  onOpenClusters,
}: ResourceActionsProps) {
  const safeReasonId = `${useId()}-safe-reason`;
  const { nudge, live } = useSafeNudge();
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
              aria-disabled={safeCluster ? true : undefined}
              aria-describedby={
                safeCluster
                  ? safeReasonId
                  : denied
                    ? reasonId
                    : protectedObject
                      ? "resource-actions-protected"
                      : undefined
              }
              onClick={() => (safeCluster ? nudge() : onAction(kind))}
              className={`rounded border border-border px-2 py-0.5 text-xs text-muted disabled:opacity-50 ${
                safeCluster ? SAFE_DISABLED_CLASS : "hover:text-accent"
              }`}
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
      {safeCluster && <SafeReason id={safeReasonId} onOpenClusters={onOpenClusters} />}
      {safeCluster && live}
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
