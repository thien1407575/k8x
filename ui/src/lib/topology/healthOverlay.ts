/**
 * CS-47 — overlay workload health on a Topology (FROZEN interface, design.md §6). Slice 47-3 replaces
 * the bodies only. The backend health is the worst of the descendant pods; workload conditions and
 * Warning events are known only to the UI, so they are merged on top. Never improves a node.
 */
import type { TopoHealth, Topology } from "../bindings";
import type { BadgeTone } from "../inspect/inspectorModel";

/** err → "bad", warn → "warn", ok → "ok"; info/muted → null (no opinion). */
export function topoHealthOfTone(_tone: BadgeTone): TopoHealth | null {
  throw new Error("not implemented (CS-47 slice 47-3)");
}

/** Worst-of(existing, override) per node id: unknown < ok < warn < bad. Pure: returns a new Topology,
 *  keeps node/edge order, ignores ids that are not in the graph. */
export function overlayHealth(_t: Topology, _overrides: ReadonlyMap<string, TopoHealth>): Topology {
  throw new Error("not implemented (CS-47 slice 47-3)");
}
