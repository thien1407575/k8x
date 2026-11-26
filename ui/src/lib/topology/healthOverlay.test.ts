/**
 * CS-47 [red] — Topology health overlay (design.md §6). Fails today: the stub throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import type { TopoHealth } from "../bindings";
import { DEP, POD_A, POD_B, RS, TOPO_FULL, node } from "./fixtures";
import { overlayHealth, topoHealthOfTone } from "./healthOverlay";

const healthOf = (t: { nodes: { id: string; health: TopoHealth }[] }, id: string) => t.nodes.find((n) => n.id === id)?.health;

describe("topoHealthOfTone", () => {
  it("err -> bad, warn -> warn, ok -> ok, info/muted -> null", () => {
    expect(topoHealthOfTone("err")).toBe("bad");
    expect(topoHealthOfTone("warn")).toBe("warn");
    expect(topoHealthOfTone("ok")).toBe("ok");
    expect(topoHealthOfTone("info")).toBeNull();
    expect(topoHealthOfTone("muted")).toBeNull();
  });
});

describe("overlayHealth", () => {
  it("raises a node to the overriding health (Deployment ok -> warn)", () => {
    const out = overlayHealth(TOPO_FULL, new Map<string, TopoHealth>([[DEP.id, "warn"]]));
    expect(healthOf(out, DEP.id)).toBe("warn");
  });

  it("never improves: a bad node stays bad under a warn override; unknown rises to ok", () => {
    const base = { ...TOPO_FULL, nodes: [node("Deployment", "web", "bad"), node("Pod", "p", "unknown")] };
    const out = overlayHealth(base, new Map<string, TopoHealth>([["Deployment/web", "warn"], ["Pod/p", "ok"]]));
    expect(healthOf(out, "Deployment/web")).toBe("bad");
    expect(healthOf(out, "Pod/p")).toBe("ok");
  });

  it("leaves other nodes, edges, order and flags untouched; ignores ids not in the graph", () => {
    const out = overlayHealth(TOPO_FULL, new Map<string, TopoHealth>([[DEP.id, "bad"], ["Deployment/ghost", "bad"]]));
    expect(out.nodes.map((n) => n.id)).toEqual(TOPO_FULL.nodes.map((n) => n.id));
    expect(healthOf(out, POD_A.id)).toBe("ok");
    expect(healthOf(out, POD_B.id)).toBe("warn");
    expect(healthOf(out, RS.id)).toBe("ok");
    expect(out.edges).toEqual(TOPO_FULL.edges);
    expect([out.root, out.namespace, out.truncated, out.omitted]).toEqual([TOPO_FULL.root, TOPO_FULL.namespace, TOPO_FULL.truncated, TOPO_FULL.omitted]);
  });

  it("is pure: the input graph is not mutated, and an empty override returns an equal graph", () => {
    const before = JSON.stringify(TOPO_FULL);
    const out = overlayHealth(TOPO_FULL, new Map<string, TopoHealth>([[DEP.id, "bad"]]));
    expect(JSON.stringify(TOPO_FULL)).toBe(before);
    expect(out).not.toBe(TOPO_FULL);
    expect(overlayHealth(TOPO_FULL, new Map<string, TopoHealth>())).toEqual(TOPO_FULL);
  });
});
