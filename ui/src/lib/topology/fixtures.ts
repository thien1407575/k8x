/**
 * CS-33 slice 33-3b - planner-owned fixtures for the topology UI tests. READ-ONLY for
 * implementers. Types only (no runtime import from the implementation modules).
 */
import type { TopologyResult } from "../api";
import type { TopoEdge, TopoHealth, TopoKind, TopoNode, Topology } from "../bindings";

/** Mirrors `TopoKind::layer()` (design.md section 4 rule 5). */
const LAYER: Record<TopoKind, number> = {
  Ingress: 0,
  Service: 1,
  Deployment: 2,
  StatefulSet: 2,
  DaemonSet: 2,
  CronJob: 2,
  ReplicaSet: 3,
  Job: 3,
  Pod: 4,
};

export const HOSTILE_NAME = "<img src=x onerror=alert(1)>";

export const node = (kind: TopoKind, name: string, health: TopoHealth = "ok"): TopoNode => ({
  id: `${kind}/${name}`,
  kind,
  name,
  layer: LAYER[kind],
  health,
});
export const edge = (from: TopoNode, to: TopoNode, kind: TopoEdge["kind"]): TopoEdge => ({ from: from.id, to: to.id, kind });

export const ING = node("Ingress", "web-ing");
export const SVC = node("Service", "web");
export const DEP = node("Deployment", "web");
export const RS = node("ReplicaSet", "web-7d9");
export const POD_A = node("Pod", "web-7d9-aaa");
export const POD_B = node("Pod", "web-7d9-bbb", "warn");

export const TOPO_FULL: Topology = {
  namespace: "shop",
  root: DEP.id,
  nodes: [POD_B, RS, DEP, ING, POD_A, SVC],
  edges: [
    edge(ING, SVC, "routes"),
    edge(SVC, POD_A, "selects"),
    edge(SVC, POD_B, "selects"),
    edge(DEP, RS, "owns"),
    edge(RS, POD_A, "owns"),
    edge(RS, POD_B, "owns"),
  ],
  truncated: false,
  omitted: 0,
};
export const RESULT_FULL: TopologyResult = { topology: TOPO_FULL, unavailable: [] };

export const TOPO_ALONE: Topology = { namespace: "shop", root: DEP.id, nodes: [DEP], edges: [], truncated: false, omitted: 0 };
export const RESULT_ALONE: TopologyResult = { topology: TOPO_ALONE, unavailable: [] };

export const RESULT_TRUNCATED: TopologyResult = { topology: { ...TOPO_FULL, truncated: true, omitted: 3 }, unavailable: [] };
export const RESULT_PARTIAL: TopologyResult = { topology: TOPO_FULL, unavailable: ["Ingress", "Job"] };

const EVIL = node("Pod", HOSTILE_NAME, "bad");
export const RESULT_EVIL: TopologyResult = {
  topology: { namespace: "shop", root: EVIL.id, nodes: [EVIL], edges: [], truncated: false, omitted: 0 },
  unavailable: [],
};

/** A graph that exceeds the UI caps (200 nodes / 600 edges) to exercise the defensive clamp. */
export function bigTopology(nodeCount: number, edgeCount: number): Topology {
  const root = node("Deployment", "root");
  const nodes: TopoNode[] = [root];
  for (let i = 0; i < nodeCount - 1; i++) nodes.push(node("Pod", `p-${String(i).padStart(4, "0")}`));
  const edges: TopoEdge[] = [];
  for (let i = 0; i < edgeCount; i++) edges.push({ from: root.id, to: nodes[1 + (i % (nodeCount - 1))].id, kind: "owns" });
  return { namespace: "shop", root: root.id, nodes, edges, truncated: false, omitted: 0 };
}

export function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
