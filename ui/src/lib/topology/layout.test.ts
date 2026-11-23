/**
 * CS-33 slice 33-3b acceptance - pure layered layout (`lib/topology/layout.ts`; ui-ux.md sections 2/5/6,
 * design.md section 4 rules 5/7). Planner-owned - READ-ONLY for implementers.
 *
 * Contract:
 *   export const NODE_W = 160, NODE_H = 44, COL_GAP = 80, ROW_GAP = 16, PAD = 24;
 *   export const LAYERS = 5;                       // Ingress | Service | workload | ReplicaSet/Job | Pod
 *   export const MAX_NODES = 200, MAX_EDGES = 600; // defensive UI clamp (the backend already caps)
 *   export interface PlacedNode extends TopoNode { x: number; y: number; w: number; h: number; row: number }
 *   export interface PlacedEdge extends TopoEdge { x1: number; y1: number; x2: number; y2: number }
 *   export interface Layout {
 *     nodes: PlacedNode[];           // stable order: layer asc, then name asc, then id asc
 *     edges: PlacedEdge[];           // only between placed nodes; deduped; stable order
 *     width: number; height: number;
 *     droppedNodes: number; droppedEdges: number;
 *   }
 *   export function layoutTopology(t: Topology): Layout;
 *   export type Dir = "left" | "right" | "up" | "down";
 *   export function neighbor(layout: Layout, id: string, dir: Dir): string | null;
 *   export function describeNode(layout: Layout, id: string): string;  // a11y text, see below
 *   export function healthShape(h: TopoHealth): "circle" | "triangle" | "square" | "diamond";
 *   export function healthLabel(h: TopoHealth): string;                // "ok" | "warning" | "bad" | "unknown"
 *   export function topoKindOfGvr(gvr: string): TopoKind | null;       // inspector entry points
 */
import { describe, expect, it } from "vitest";
import {
  COL_GAP,
  LAYERS,
  MAX_EDGES,
  MAX_NODES,
  NODE_H,
  NODE_W,
  PAD,
  ROW_GAP,
  describeNode,
  healthLabel,
  healthShape,
  layoutTopology,
  neighbor,
  topoKindOfGvr,
} from "./layout";
import { DEP, ING, POD_A, POD_B, RESULT_EVIL, RS, SVC, TOPO_ALONE, TOPO_FULL, bigTopology, edge, node } from "./fixtures";

const byId = (l: ReturnType<typeof layoutTopology>, id: string) => {
  const n = l.nodes.find((x) => x.id === id);
  if (!n) throw new Error(`missing ${id}`);
  return n;
};

describe("layoutTopology - columns and order", () => {
  it("places every node in the column of its layer", () => {
    const l = layoutTopology(TOPO_FULL);
    expect(LAYERS).toBe(5);
    for (const n of l.nodes) {
      expect(n.x).toBe(PAD + n.layer * (NODE_W + COL_GAP));
      expect(n.w).toBe(NODE_W);
      expect(n.h).toBe(NODE_H);
    }
    expect(byId(l, ING.id).x).toBeLessThan(byId(l, SVC.id).x);
    expect(byId(l, SVC.id).x).toBeLessThan(byId(l, DEP.id).x);
    expect(byId(l, DEP.id).x).toBeLessThan(byId(l, RS.id).x);
    expect(byId(l, RS.id).x).toBeLessThan(byId(l, POD_A.id).x);
  });

  it("is deterministic and independent of the input order (stable: layer, name, id)", () => {
    const a = layoutTopology(TOPO_FULL);
    const b = layoutTopology({ ...TOPO_FULL, nodes: [...TOPO_FULL.nodes].reverse(), edges: [...TOPO_FULL.edges].reverse() });
    expect(b.nodes).toEqual(a.nodes);
    expect(b.edges).toEqual(a.edges);
    expect(a.nodes.map((n) => n.id)).toEqual([ING.id, SVC.id, DEP.id, RS.id, POD_A.id, POD_B.id]);
  });

  it("stacks nodes of a layer in rows with ROW_GAP; row index is 0-based", () => {
    const l = layoutTopology(TOPO_FULL);
    const a = byId(l, POD_A.id);
    const b = byId(l, POD_B.id);
    expect([a.row, b.row]).toEqual([0, 1]);
    expect(a.y).toBe(PAD);
    expect(b.y).toBe(PAD + NODE_H + ROW_GAP);
  });

  it("size covers all five columns and the tallest one", () => {
    const l = layoutTopology(TOPO_FULL);
    expect(l.width).toBe(PAD * 2 + 5 * NODE_W + 4 * COL_GAP);
    expect(l.height).toBe(PAD * 2 + 2 * NODE_H + ROW_GAP);
  });

  it("a single node and an empty graph both lay out (no NaN, no throw)", () => {
    const one = layoutTopology(TOPO_ALONE);
    expect(one.nodes).toHaveLength(1);
    expect(one.edges).toHaveLength(0);
    const none = layoutTopology({ ...TOPO_ALONE, nodes: [] });
    expect(none.nodes).toEqual([]);
    for (const v of [one.width, one.height, none.width, none.height]) expect(Number.isFinite(v)).toBe(true);
  });
});

describe("layoutTopology - edges", () => {
  it("connects the right edge of the source to the left edge of the target", () => {
    const l = layoutTopology(TOPO_FULL);
    const e = l.edges.find((x) => x.from === ING.id && x.to === SVC.id);
    expect(e).toBeDefined();
    const s = byId(l, ING.id);
    const t = byId(l, SVC.id);
    expect(e).toMatchObject({ x1: s.x + NODE_W, y1: s.y + NODE_H / 2, x2: t.x, y2: t.y + NODE_H / 2, kind: "routes" });
  });

  it("keeps edges only between existing nodes and drops duplicates", () => {
    const ghost = node("Pod", "ghost");
    const l = layoutTopology({
      ...TOPO_FULL,
      edges: [...TOPO_FULL.edges, edge(DEP, ghost, "owns"), edge(ghost, RS, "owns"), edge(ING, SVC, "routes")],
    });
    expect(l.edges).toHaveLength(TOPO_FULL.edges.length);
    expect(l.edges.some((e) => e.from === ghost.id || e.to === ghost.id)).toBe(false);
    expect(l.droppedEdges).toBe(0);
  });

  it("every placed edge goes strictly left to right", () => {
    for (const e of layoutTopology(TOPO_FULL).edges) expect(e.x2).toBeGreaterThan(e.x1);
  });
});

describe("layoutTopology - defensive caps", () => {
  it("clamps to MAX_NODES / MAX_EDGES, reports what was dropped, never emits a dangling edge", () => {
    expect(MAX_NODES).toBe(200);
    expect(MAX_EDGES).toBe(600);
    const l = layoutTopology(bigTopology(260, 900));
    expect(l.nodes).toHaveLength(200);
    expect(l.droppedNodes).toBe(60);
    expect(l.edges.length).toBeLessThanOrEqual(600);
    const ids = new Set(l.nodes.map((n) => n.id));
    for (const e of l.edges) {
      expect(ids.has(e.from)).toBe(true);
      expect(ids.has(e.to)).toBe(true);
    }
    expect(l.droppedEdges).toBeGreaterThanOrEqual(0);
  });

  it("the root is never the dropped node", () => {
    const t = bigTopology(260, 10);
    const l = layoutTopology(t);
    expect(l.nodes.some((n) => n.id === t.root)).toBe(true);
  });
});

describe("neighbor (keyboard graph navigation)", () => {
  const l = layoutTopology(TOPO_FULL);
  it("right / left move across layers to the nearest populated column", () => {
    expect(neighbor(l, ING.id, "right")).toBe(SVC.id);
    expect(neighbor(l, SVC.id, "right")).toBe(DEP.id);
    expect(neighbor(l, DEP.id, "left")).toBe(SVC.id);
    expect(neighbor(l, DEP.id, "right")).toBe(RS.id);
  });
  it("up / down move within a layer; clamped at the ends (null)", () => {
    expect(neighbor(l, POD_A.id, "down")).toBe(POD_B.id);
    expect(neighbor(l, POD_B.id, "up")).toBe(POD_A.id);
    expect(neighbor(l, POD_A.id, "up")).toBeNull();
    expect(neighbor(l, POD_B.id, "down")).toBeNull();
  });
  it("no neighbour past the first / last column; unknown id -> null", () => {
    expect(neighbor(l, ING.id, "left")).toBeNull();
    expect(neighbor(l, POD_A.id, "right")).toBeNull();
    expect(neighbor(l, "Pod/nope", "right")).toBeNull();
  });
  it("skips empty columns", () => {
    const sparse = layoutTopology({ ...TOPO_ALONE, nodes: [ING, POD_A], edges: [], root: ING.id });
    expect(neighbor(sparse, ING.id, "right")).toBe(POD_A.id);
  });
});

describe("describeNode (a11y: kind, name, health, relation)", () => {
  const l = layoutTopology(TOPO_FULL);
  it("matches the ui-ux.md section 6 form for an owned pod", () => {
    expect(describeNode(l, POD_A.id)).toBe("Pod web-7d9-aaa, health ok, owned by ReplicaSet web-7d9");
  });
  it("uses the health word for warnings", () => {
    expect(describeNode(l, POD_B.id)).toContain("health warning");
  });
  it("names selectors and routers", () => {
    expect(describeNode(l, POD_A.id)).not.toContain("selected by");
    expect(describeNode(l, SVC.id)).toContain("routed from Ingress web-ing");
  });
  it("a node without incoming edges has no relation suffix", () => {
    expect(describeNode(l, ING.id)).toBe("Ingress web-ing, health ok");
  });
  it("keeps a hostile name verbatim (text only; the component never parses it)", () => {
    const e = layoutTopology(RESULT_EVIL.topology);
    expect(describeNode(e, RESULT_EVIL.topology.root)).toContain("<img src=x onerror=alert(1)>");
  });
});

describe("health presentation (never colour alone)", () => {
  it("distinct shapes and labels", () => {
    expect(healthShape("ok")).toBe("circle");
    expect(healthShape("warn")).toBe("triangle");
    expect(healthShape("bad")).toBe("square");
    expect(healthShape("unknown")).toBe("diamond");
    expect([healthLabel("ok"), healthLabel("warn"), healthLabel("bad"), healthLabel("unknown")]).toEqual(["ok", "warning", "bad", "unknown"]);
  });
});

describe("topoKindOfGvr", () => {
  it("maps the topology kinds", () => {
    expect(topoKindOfGvr("v1/pods")).toBe("Pod");
    expect(topoKindOfGvr("v1/services")).toBe("Service");
    expect(topoKindOfGvr("apps/v1/deployments")).toBe("Deployment");
    expect(topoKindOfGvr("apps/v1/statefulsets")).toBe("StatefulSet");
    expect(topoKindOfGvr("apps/v1/daemonsets")).toBe("DaemonSet");
    expect(topoKindOfGvr("apps/v1/replicasets")).toBe("ReplicaSet");
    expect(topoKindOfGvr("batch/v1/jobs")).toBe("Job");
    expect(topoKindOfGvr("batch/v1/cronjobs")).toBe("CronJob");
    expect(topoKindOfGvr("networking.k8s.io/v1/ingresses")).toBe("Ingress");
  });
  it("everything else (incl. Secrets) is null", () => {
    for (const g of ["v1/configmaps", "v1/secrets", "v1/nodes", "rbac.authorization.k8s.io/v1/roles", "", "__proto__"]) {
      expect(topoKindOfGvr(g), g).toBeNull();
    }
  });
});
