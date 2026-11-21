/**
 * CS-33 slice 33-3b - pure layered layout for the topology graph (ui-ux.md
 * sections 2/5/6, design.md section 4 rules 5/7). Five fixed columns (one per
 * `TopoKind::layer`), nodes stacked per column in a stable order (layer, name,
 * id), edges drawn right edge -> left edge. No DOM, no I/O: the component only
 * renders what this returns. The backend already caps the graph; the clamp here
 * is defensive.
 */
import type { TopoEdge, TopoHealth, TopoKind, TopoNode, Topology } from "../bindings";

export const NODE_W = 160;
export const NODE_H = 44;
export const COL_GAP = 80;
export const ROW_GAP = 16;
export const PAD = 24;
export const LAYERS = 5;
export const MAX_NODES = 200;
export const MAX_EDGES = 600;

export interface PlacedNode extends TopoNode {
  x: number;
  y: number;
  w: number;
  h: number;
  row: number;
}

export interface PlacedEdge extends TopoEdge {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

export interface Layout {
  nodes: PlacedNode[];
  edges: PlacedEdge[];
  width: number;
  height: number;
  droppedNodes: number;
  droppedEdges: number;
}

export type Dir = "left" | "right" | "up" | "down";

const cmp = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const clampLayer = (n: number): number => (Number.isFinite(n) ? Math.min(LAYERS - 1, Math.max(0, Math.trunc(n))) : 0);

function compareNodes(a: TopoNode, b: TopoNode): number {
  return clampLayer(a.layer) - clampLayer(b.layer) || cmp(a.name, b.name) || cmp(a.id, b.id);
}

export function layoutTopology(t: Topology): Layout {
  const sorted = [...t.nodes].sort(compareNodes);
  // Defensive clamp: the root is always kept, the rest in stable order.
  let kept = sorted;
  if (sorted.length > MAX_NODES) {
    const root = sorted.find((n) => n.id === t.root);
    const rest = sorted.filter((n) => n !== root);
    kept = [...(root ? [root] : []), ...rest].slice(0, MAX_NODES).sort(compareNodes);
  }
  const droppedNodes = sorted.length - kept.length;

  const rowOfLayer = new Array<number>(LAYERS).fill(0);
  const nodes: PlacedNode[] = kept.map((n) => {
    const layer = clampLayer(n.layer);
    const row = rowOfLayer[layer]++;
    return {
      ...n,
      layer,
      x: PAD + layer * (NODE_W + COL_GAP),
      y: PAD + row * (NODE_H + ROW_GAP),
      w: NODE_W,
      h: NODE_H,
      row,
    };
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));

  const seen = new Set<string>();
  const forward: PlacedEdge[] = [];
  let droppedEdges = 0;
  const orderedEdges = [...t.edges].sort((a, b) => cmp(a.from, b.from) || cmp(a.to, b.to) || cmp(a.kind, b.kind));
  for (const e of orderedEdges) {
    const s = byId.get(e.from);
    const d = byId.get(e.to);
    if (!s || !d) continue; // dangling: not an edge between placed nodes
    const key = `${e.from}\u0000${e.to}\u0000${e.kind}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (d.x <= s.x + s.w) {
      droppedEdges++; // not strictly left to right: cannot be drawn
      continue;
    }
    forward.push({ ...e, x1: s.x + s.w, y1: s.y + s.h / 2, x2: d.x, y2: d.y + d.h / 2 });
  }
  const edges = forward.slice(0, MAX_EDGES);
  droppedEdges += forward.length - edges.length;

  const maxRows = Math.max(0, ...rowOfLayer);
  return {
    nodes,
    edges,
    width: PAD * 2 + LAYERS * NODE_W + (LAYERS - 1) * COL_GAP,
    height: PAD * 2 + (maxRows === 0 ? 0 : maxRows * NODE_H + (maxRows - 1) * ROW_GAP),
    droppedNodes,
    droppedEdges,
  };
}

/** Keyboard navigation: left/right to the nearest populated column, up/down inside a column. */
export function neighbor(layout: Layout, id: string, dir: Dir): string | null {
  const cur = layout.nodes.find((n) => n.id === id);
  if (!cur) return null;
  if (dir === "up" || dir === "down") {
    const want = cur.row + (dir === "up" ? -1 : 1);
    return layout.nodes.find((n) => n.layer === cur.layer && n.row === want)?.id ?? null;
  }
  const step = dir === "left" ? -1 : 1;
  for (let l = cur.layer + step; l >= 0 && l < LAYERS; l += step) {
    const col = layout.nodes.filter((n) => n.layer === l);
    if (col.length === 0) continue;
    let best = col[0];
    for (const n of col) if (Math.abs(n.row - cur.row) < Math.abs(best.row - cur.row)) best = n;
    return best.id;
  }
  return null;
}

const RELATION: { kind: TopoEdge["kind"]; phrase: string }[] = [
  { kind: "owns", phrase: "owned by" },
  { kind: "routes", phrase: "routed from" },
  { kind: "selects", phrase: "selected by" },
];

/** Accessible text of one node: kind, name, health and the strongest incoming relation. */
export function describeNode(layout: Layout, id: string): string {
  const n = layout.nodes.find((x) => x.id === id);
  if (!n) return "";
  const base = `${n.kind} ${n.name}, health ${healthLabel(n.health)}`;
  for (const { kind, phrase } of RELATION) {
    const e = layout.edges.find((x) => x.to === id && x.kind === kind);
    const from = e ? layout.nodes.find((x) => x.id === e.from) : undefined;
    if (from) return `${base}, ${phrase} ${from.kind} ${from.name}`;
  }
  return base;
}

export function healthShape(h: TopoHealth): "circle" | "triangle" | "square" | "diamond" {
  switch (h) {
    case "ok":
      return "circle";
    case "warn":
      return "triangle";
    case "bad":
      return "square";
    default:
      return "diamond";
  }
}

export function healthLabel(h: TopoHealth): string {
  switch (h) {
    case "ok":
      return "ok";
    case "warn":
      return "warning";
    case "bad":
      return "bad";
    default:
      return "unknown";
  }
}

const GVR_KINDS: ReadonlyMap<string, TopoKind> = new Map<string, TopoKind>([
  ["v1/pods", "Pod"],
  ["v1/services", "Service"],
  ["apps/v1/deployments", "Deployment"],
  ["apps/v1/statefulsets", "StatefulSet"],
  ["apps/v1/daemonsets", "DaemonSet"],
  ["apps/v1/replicasets", "ReplicaSet"],
  ["batch/v1/jobs", "Job"],
  ["batch/v1/cronjobs", "CronJob"],
  ["networking.k8s.io/v1/ingresses", "Ingress"],
]);

/** Inspector entry points: the topology kind of a gvr, else null (Secrets and the rest never qualify). */
export function topoKindOfGvr(gvr: string): TopoKind | null {
  return GVR_KINDS.get(gvr) ?? null;
}
