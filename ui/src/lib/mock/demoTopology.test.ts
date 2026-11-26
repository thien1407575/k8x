/**
 * CS-54 54-1 (implementer-owned) — topology built from rows + the pod model (D4).
 */
import { describe, expect, it } from "vitest";
import { demoTopologyFor, worstHealth } from "./demoTopology";

describe("worstHealth", () => {
  it("is the worst of its inputs", () => {
    expect(worstHealth(["ok", "warn"])).toBe("warn");
    expect(worstHealth(["ok", "bad", "warn"])).toBe("bad");
    expect(worstHealth(["ok", "ok"])).toBe("ok");
  });

  it("ignores unknown children, and is unknown with nothing to judge", () => {
    expect(worstHealth(["unknown", "ok"])).toBe("ok");
    expect(worstHealth([])).toBe("unknown");
    expect(worstHealth(["unknown"])).toBe("unknown");
  });
});

describe("demoTopologyFor", () => {
  it("Deployment -> ReplicaSet -> Pods, health inherited worst-of", () => {
    const res = demoTopologyFor("payments", { kind: "Deployment", name: "payments-gateway" });
    expect(res).not.toBeNull();
    if (res === null) return;
    const t = res.topology;
    expect(t.root).toBe("Deployment/payments-gateway");
    const pods = t.nodes.filter((n) => n.kind === "Pod");
    expect(pods.map((n) => n.name).sort()).toEqual([
      "payments-gateway-7d9f6-2xkq8",
      "payments-gateway-7d9f6-h4m2c",
      "payments-gateway-7d9f6-r9vtn",
    ]);
    expect(pods.find((n) => n.name.endsWith("2xkq8"))?.health).toBe("ok");
    expect(pods.find((n) => n.name.endsWith("h4m2c"))?.health).toBe("bad");
    const rs = t.nodes.find((n) => n.kind === "ReplicaSet");
    expect(rs?.name).toBe("payments-gateway-7d9f6");
    expect(rs?.health).toBe("bad");
    expect(t.nodes.find((n) => n.id === t.root)?.health).toBe("bad");
    const owns = t.edges.filter((e) => e.kind === "owns");
    expect(owns.filter((e) => e.from === "Deployment/payments-gateway" && e.to === "ReplicaSet/payments-gateway-7d9f6")).toHaveLength(1);
    expect(owns.filter((e) => e.from === "ReplicaSet/payments-gateway-7d9f6" && e.to.startsWith("Pod/"))).toHaveLength(3);
  });

  it("every edge joins two nodes and ids are unique", () => {
    const res = demoTopologyFor("checkout", { kind: "Deployment", name: "checkout-api" });
    expect(res).not.toBeNull();
    if (res === null) return;
    const ids = res.topology.nodes.map((n) => n.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of res.topology.edges) {
      expect(ids.includes(e.from), e.from).toBe(true);
      expect(ids.includes(e.to), e.to).toBe(true);
    }
  });

  it("a Service root selects pods and is routed to by an Ingress", () => {
    const res = demoTopologyFor("checkout", { kind: "Service", name: "checkout-api" });
    expect(res).not.toBeNull();
    if (res === null) return;
    const edges = res.topology.edges;
    expect(edges.some((e) => e.kind === "selects" && e.from === "Service/checkout-api" && e.to.startsWith("Pod/"))).toBe(true);
    expect(edges.some((e) => e.kind === "routes" && e.to === "Service/checkout-api")).toBe(true);
  });

  it("an unknown root is null (the adapter keeps the single-node result)", () => {
    expect(demoTopologyFor("checkout", { kind: "Deployment", name: "nope" })).toBeNull();
    expect(demoTopologyFor("nope-ns", { kind: "Deployment", name: "checkout-api" })).toBeNull();
  });
});
