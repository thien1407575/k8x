/**
 * CS-46 46-3 — owner references for the Inspector (design §6).
 *
 * `OwnerLink` renders `<Kind>/<name>` as a link only when the owner kind
 * resolves through the host's `resolveOwner` AND `onShowResource` is given
 * (same path as `ObjectBody`); otherwise plain text. Cluster text goes through
 * `displayText`. No IPC.
 *
 * `InspectorRelated` is the `related` tab body for generic kinds: the child's
 * `metadata.ownerReferences`, plus an optional `children` slot for per-kind
 * lists added by later changes (CS-47/CS-48).
 */
import type { ReactNode } from "react";
import { displayText } from "../../lib/inspect/inspect";

export type OwnerResolver = (apiVersion: string, kind: string) => { gvr: string; namespaced: boolean } | null;
export type OwnerShowResource = (args: { gvr: string; namespace: string; select: string }) => void;

export type OwnerRefView = { apiVersion: string; kind: string; name: string };

/**
 * Pod `controlledBy` carries no apiVersion; map the kinds that own Pods.
 * Unknown kinds give "" which never resolves, so they stay plain text.
 */
export function podOwnerApiVersion(kind: string): string {
  switch (kind) {
    case "ReplicaSet":
    case "StatefulSet":
    case "DaemonSet":
    case "Deployment":
      return "apps/v1";
    case "Job":
    case "CronJob":
      return "batch/v1";
    case "ReplicationController":
      return "v1";
    default:
      return "";
  }
}

export function OwnerLink({
  owner,
  namespace,
  resolveOwner,
  onShowResource,
  testId = "inspector-related-owner",
}: {
  owner: OwnerRefView;
  /** Namespace of the child object (null for cluster-scoped children). */
  namespace: string | null;
  resolveOwner?: OwnerResolver;
  onShowResource?: OwnerShowResource;
  testId?: string;
}) {
  const label = `${displayText(owner.kind)}/${displayText(owner.name)}`;
  const target = resolveOwner?.(owner.apiVersion, owner.kind) ?? null;
  if (target !== null && onShowResource !== undefined) {
    return (
      <button
        type="button"
        data-testid={`${testId}-link`}
        onClick={() =>
          onShowResource({
            gvr: target.gvr,
            namespace: target.namespaced ? (namespace ?? "*") : "*",
            select: owner.name,
          })
        }
        className="mono min-w-0 [overflow-wrap:anywhere] text-left text-accent hover:underline"
      >
        {label}
      </button>
    );
  }
  return (
    <span data-testid={`${testId}-text`} className="mono min-w-0 [overflow-wrap:anywhere] text-fg">
      {label}
    </span>
  );
}

export type InspectorRelatedProps = {
  owners: readonly OwnerRefView[];
  namespace: string | null;
  resolveOwner?: OwnerResolver;
  onShowResource?: OwnerShowResource;
  /** Per-kind related lists (CS-47/CS-48) rendered after the owners. */
  children?: ReactNode;
};

export default function InspectorRelated({ owners, namespace, resolveOwner, onShowResource, children }: InspectorRelatedProps) {
  return (
    <div data-testid="inspector-related-body" className="flex min-w-0 flex-col gap-2">
      {owners.length === 0 ? (
        <p className="text-muted">No related objects.</p>
      ) : (
        <ul className="flex flex-col gap-0.5">
          {owners.map((o, i) => (
            <li key={`${o.kind}-${o.name}-${i}`} className="flex min-w-0 gap-1">
              <OwnerLink owner={o} namespace={namespace} resolveOwner={resolveOwner} onShowResource={onShowResource} />
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}
