/**
 * CS-47 47-2 — child lists of one workload (design.md §5), no new IPC: only `listResourceTable`.
 * Starts once the document is loaded, once per (identity, tick, selector); a stale answer is dropped by
 * identity; a failing call is a section-local `error` (never throws, the rest keeps rendering).
 * Every call uses the object's own namespace and the window's cluster (#34): no cluster/context argument.
 */
import { useEffect, useState } from "react";
import { listResourceTable } from "../../../lib/api";
import { podSelectorOf } from "../../../lib/inspect/workload/related";
import type { WorkloadKind } from "../../../lib/inspect/workload/health";

export type ChildRow = { name: string; namespace: string | null; createdAt: string | null; cells: (string | null)[] };

export type ChildSection =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; columns: string[]; rows: ChildRow[] }
  | { status: "error"; code: string };

export type WorkloadChildren = {
  pods: ChildSection;
  replicaSets: ChildSection;
  jobs: ChildSection;
  claims: ChildSection;
};

export type UseWorkloadChildrenOptions = {
  clusterId: string;
  namespace: string;
  kind: WorkloadKind | null;
  name: string;
  doc: Record<string, unknown> | null;
  /** The owning view's refresh tick. */
  tick: number;
  enabled: boolean;
};

const IDLE: ChildSection = { status: "idle" };
const NONE: WorkloadChildren = { pods: IDLE, replicaSets: IDLE, jobs: IDLE, claims: IDLE };

type Which = keyof WorkloadChildren;

function codeOf(e: unknown): string {
  if (typeof e === "object" && e !== null && "kind" in e && typeof (e as { kind: unknown }).kind === "string") {
    return (e as { kind: string }).kind;
  }
  return "error";
}

function fetchSection(clusterId: string, namespace: string, resource: string, labelSelector: string | null): Promise<ChildSection> {
  return listResourceTable({
    clusterId,
    group: resource === "replicasets" ? "apps" : resource === "jobs" ? "batch" : "",
    version: "v1",
    resource,
    namespace,
    allNamespaces: false,
    labelSelector,
    fieldSelector: null,
    limit: 200,
    continueToken: null,
  }).then(
    (page): ChildSection => ({
      status: "ready",
      columns: page.columns.map((c) => c.name),
      rows: page.rows.map((r) => ({ name: r.name, namespace: r.namespace, createdAt: r.createdAt, cells: r.cells })),
    }),
    (e: unknown): ChildSection => ({ status: "error", code: codeOf(e) }),
  );
}

type Step = { which: Which; resource: string; selector: string | null };

/** Which lists a kind needs (≤ 2 calls). Selector-based lists are skipped when there is no selector. */
function plan(kind: WorkloadKind, selector: string | null): Step[] {
  const bySelector = (which: Which, resource: string): Step[] => (selector === null ? [] : [{ which, resource, selector }]);
  switch (kind) {
    case "Deployment":
      return [...bySelector("pods", "pods"), ...bySelector("replicaSets", "replicasets")];
    case "StatefulSet":
      return [...bySelector("pods", "pods"), { which: "claims", resource: "persistentvolumeclaims", selector: null }];
    case "DaemonSet":
    case "Job":
      return bySelector("pods", "pods");
    case "CronJob":
      return [{ which: "jobs", resource: "jobs", selector: null }];
  }
}

export function useWorkloadChildren({ clusterId, namespace, kind, name, doc, tick, enabled }: UseWorkloadChildrenOptions): WorkloadChildren {
  const identity = `${clusterId}|${namespace}|${kind ?? ""}|${name}`;
  const loaded = doc !== null;
  const selector = doc === null ? null : podSelectorOf(doc);
  const [state, setState] = useState<{ key: string; data: WorkloadChildren }>({ key: "", data: NONE });

  useEffect(() => {
    if (!enabled || kind === null || !loaded) return;
    const steps = plan(kind, selector);
    if (steps.length === 0) return;
    let alive = true;
    const key = `${identity}|${tick}|${selector ?? ""}`;
    setState((prev) => {
      const keep = prev.key.startsWith(`${identity}|`) ? prev.data : NONE;
      const next: WorkloadChildren = { ...keep };
      for (const s of steps) if (next[s.which].status === "idle") next[s.which] = { status: "loading" };
      return { key, data: next };
    });
    for (const s of steps) {
      void fetchSection(clusterId, namespace, s.resource, s.selector).then((section) => {
        if (!alive) return;
        setState((prev) => (prev.key === key ? { key, data: { ...prev.data, [s.which]: section } } : prev));
      });
    }
    return () => {
      alive = false;
    };
  }, [clusterId, namespace, kind, identity, tick, enabled, loaded, selector]);

  return state.key.startsWith(`${identity}|`) ? state.data : NONE;
}
