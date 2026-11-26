/**
 * CS-54 D4 — demo topology built from the served rows + the pod model:
 * Ingress → Service (`routes`), Service → Pod (`selects`),
 * Deployment/StatefulSet/DaemonSet/Job → (ReplicaSet →) Pod (`owns`).
 * ReplicaSets are NOT a listable demo kind; they exist only as topology
 * nodes, `controlledBy` and `ownerReferences` (D4). Health is worst-of:
 * a Pod is `bad` for CrashLoopBackOff-like states, `warn` for Pending / not
 * ready, else `ok`; every other node inherits the worst of its children.
 */
import type { TopoEdge, TopoHealth, TopoKind, TopoNode, TopologyResult, TopologyRoot } from "../bindings";
import { demoServedDoc, demoServedTable } from "./demoMatrix";
import { demoPodReady, demoPods, type DemoPod } from "./demoPods";

/** Layout column per kind (mirrors Rust `TopoKind::layer`). */
const LAYER: Readonly<Record<TopoKind, number>> = {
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

const RANK: Readonly<Record<TopoHealth, number>> = { unknown: 0, ok: 1, warn: 2, bad: 3 };

/** Worst of the inputs; `unknown` children are ignored, nothing to judge → `unknown`. */
export function worstHealth(list: readonly TopoHealth[]): TopoHealth {
  let worst: TopoHealth = "unknown";
  for (const h of list) if (RANK[h] > RANK[worst]) worst = h;
  return worst;
}

const BAD_STATUS: ReadonlySet<string> = new Set(["CrashLoopBackOff", "BackOff", "Error", "Evicted", "Failed", "ImagePullBackOff", "ErrImagePull"]);
const WARN_STATUS: ReadonlySet<string> = new Set(["Pending", "ContainerCreating", "Terminating"]);

function podHealth(p: DemoPod): TopoHealth {
  const status = p.describe.status;
  if (BAD_STATUS.has(status)) return "bad";
  if (WARN_STATUS.has(status)) return "warn";
  if (status === "Completed") return "ok";
  const [ready, total] = demoPodReady(p).split("/").map((n) => Number.parseInt(n, 10));
  return ready < total ? "warn" : "ok";
}

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

/** Service names an Ingress routes to (from its served document). */
function backendsOf(namespace: string, ingress: string): string[] {
  const row = demoServedTable("networking.k8s.io/v1/ingresses")?.rows.find((r) => r.name === ingress && r.namespace === namespace);
  if (row === undefined) return [];
  const rules = rec(demoServedDoc("networking.k8s.io/v1/ingresses", row)?.spec).rules;
  const names = new Set<string>();
  for (const rule of Array.isArray(rules) ? rules : []) {
    const paths = rec(rec(rule).http).paths;
    for (const p of Array.isArray(paths) ? paths : []) {
      const svc = rec(rec(rec(p).backend).service).name;
      if (typeof svc === "string") names.add(svc);
    }
  }
  return [...names];
}

function namesIn(gvr: string, namespace: string): string[] {
  return (demoServedTable(gvr)?.rows ?? []).filter((r) => r.namespace === namespace).map((r) => r.name);
}

function dropLast(name: string): string {
  return name.split("-").slice(0, -1).join("-") || name;
}

/**
 * Topology around `root` in one demo namespace, or `null` when the root is not
 * a demo object (the adapter then keeps the single-node result).
 */
export function demoTopologyFor(namespace: string, root: TopologyRoot): TopologyResult | null {
  const pods = demoPods().filter((p) => p.namespace === namespace);
  const kinds = new Map<string, TopoKind>();
  const edges: TopoEdge[] = [];
  const id = (kind: TopoKind, name: string): string => {
    const key = `${kind}/${name}`;
    kinds.set(key, kind);
    return key;
  };
  const edge = (from: string, to: string, kind: TopoEdge["kind"]): void => {
    if (!edges.some((e) => e.from === from && e.to === to && e.kind === kind)) edges.push({ from, to, kind });
  };

  const deployments = new Set(namesIn("apps/v1/deployments", namespace));
  for (const p of pods) {
    const podId = id("Pod", p.name);
    const owner = p.owner;
    if (owner.kind === "ReplicaSet") {
      const rs = id("ReplicaSet", owner.name);
      edge(rs, podId, "owns");
      const deploy = dropLast(owner.name);
      if (deployments.has(deploy)) edge(id("Deployment", deploy), rs, "owns");
    } else if (owner.kind === "StatefulSet" || owner.kind === "DaemonSet" || owner.kind === "Job") {
      edge(id(owner.kind, owner.name), podId, "owns");
    }
  }
  const services = namesIn("v1/services", namespace);
  for (const svc of services) {
    const sid = id("Service", svc);
    for (const p of pods) if (p.app === svc) edge(sid, id("Pod", p.name), "selects");
  }
  for (const ing of namesIn("networking.k8s.io/v1/ingresses", namespace)) {
    const iid = id("Ingress", ing);
    for (const b of backendsOf(namespace, ing)) if (services.includes(b)) edge(iid, id("Service", b), "routes");
  }

  const rootId = `${root.kind}/${root.name}`;
  if (!kinds.has(rootId)) return null;

  // Connected component of the root (edges read as undirected).
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
    adj.set(e.to, [...(adj.get(e.to) ?? []), e.from]);
  }
  const seen = new Set<string>([rootId]);
  const queue = [rootId];
  for (let q = queue.shift(); q !== undefined; q = queue.shift()) {
    for (const next of adj.get(q) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }

  // Health, bottom-up over the (acyclic) owns/selects/routes edges.
  const podByKey = new Map(pods.map((p) => [`Pod/${p.name}`, p]));
  const health = new Map<string, TopoHealth>();
  const healthOf = (nodeId: string): TopoHealth => {
    const known = health.get(nodeId);
    if (known !== undefined) return known;
    const pod = podByKey.get(nodeId);
    const h = pod !== undefined ? podHealth(pod) : worstHealth(edges.filter((e) => e.from === nodeId).map((e) => healthOf(e.to)));
    health.set(nodeId, h);
    return h;
  };

  const nodes: TopoNode[] = [];
  for (const nodeId of seen) {
    const kind = kinds.get(nodeId);
    if (kind === undefined) continue;
    nodes.push({ id: nodeId, kind, name: nodeId.slice(kind.length + 1), layer: LAYER[kind], health: healthOf(nodeId) });
  }
  return {
    topology: {
      namespace,
      root: rootId,
      nodes,
      edges: edges.filter((e) => seen.has(e.from) && seen.has(e.to)),
      truncated: false,
      omitted: 0,
    },
    unavailable: [],
  };
}
