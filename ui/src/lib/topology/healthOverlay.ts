/**
 * CS-47 — overlay workload health on a Topology (FROZEN interface, design.md §6). Slice 47-1 replaces
 * the bodies only (tasks.md 47-1). The backend health is the worst of the descendant pods; workload
 * conditions and Warning events are known only to the UI, so they are merged on top. Never improves a node.
 */
import type { TopoHealth, Topology } from "../bindings";
import type { BadgeTone } from "../inspect/inspectorModel";

/** err → "bad", warn → "warn", ok → "ok"; info/muted → null (no opinion). */
export function topoHealthOfTone(tone: BadgeTone): TopoHealth | null {
  switch (tone) {
    case "err":
      return "bad";
    case "warn":
      return "warn";
    case "ok":
      return "ok";
    default:
      return null;
  }
}

const RANK: Readonly<Record<TopoHealth, number>> = { unknown: 0, ok: 1, warn: 2, bad: 3 };

/** Worst-of(existing, override) per node id: unknown < ok < warn < bad. Pure: returns a new Topology,
 *  keeps node/edge order, ignores ids that are not in the graph. */
export function overlayHealth(t: Topology, overrides: ReadonlyMap<string, TopoHealth>): Topology {
  return {
    ...t,
    nodes: t.nodes.map((n) => {
      const o = overrides.get(n.id);
      return o !== undefined && RANK[o] > RANK[n.health] ? { ...n, health: o } : { ...n };
    }),
    edges: t.edges.map((e) => ({ ...e })),
  };
}
