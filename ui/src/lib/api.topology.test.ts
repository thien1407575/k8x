/**
 * CS-33 33-2a — `topologyGet` adapter in fixture mode
 * (openspec/changes/cs-33-helm-topology/design.md §4).
 */
import { describe, expect, it } from "vitest";
import { topologyGet } from "./api";

describe("api.topologyGet — fixture mode", () => {
  it("is the root alone with unknown health", async () => {
    const out = await topologyGet("kind-k8x-test", "shop", { kind: "Deployment", name: "web" });
    expect(out.unavailable).toEqual([]);
    expect(out.topology.namespace).toBe("shop");
    expect(out.topology.root).toBe("Deployment/web");
    expect(out.topology.edges).toEqual([]);
    expect(out.topology.truncated).toBe(false);
    expect(out.topology.nodes).toEqual([
      { id: "Deployment/web", kind: "Deployment", name: "web", layer: 2, health: "unknown" },
    ]);
  });

  it("uses the layer column of the kind", async () => {
    const pod = await topologyGet("c", "shop", { kind: "Pod", name: "web-1" });
    expect(pod.topology.nodes[0].layer).toBe(4);
    const ing = await topologyGet("c", "shop", { kind: "Ingress", name: "web" });
    expect(ing.topology.nodes[0].layer).toBe(0);
  });
});
