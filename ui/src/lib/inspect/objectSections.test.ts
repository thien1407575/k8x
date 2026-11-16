/**
 * CS-21-2d acceptance - pure kind sections + generic tree (ui-ux.md 5.2).
 * Pins: row labels/values of the listed kinds, group gating (a CRD named
 * "Service" gets no Service section), Secret/ConfigMap show KEYS only, tree
 * caps (depth 6, 200 nodes + `more`, string 512), managedFields excluded,
 * `__proto__` safe, `parseObjectView` carries uid/ownerReferences/sections.
 */
import { describe, expect, it } from "vitest";
import { buildTree, genericSections, kindSections, TREE_MAX_DEPTH, TREE_MAX_NODES, TREE_STRING_MAX } from "./objectSections";
import { parseObjectView } from "./objectView";

const rowOf = (s: { rows: readonly { label: string; value?: string; chips?: readonly string[] }[] }, label: string) =>
  s.rows.find((r) => r.label === label);

describe("constants", () => {
  it("match ui-ux 5.2", () => {
    expect([TREE_MAX_DEPTH, TREE_MAX_NODES, TREE_STRING_MAX]).toEqual([6, 200, 512]);
  });
});

describe("kindSections", () => {
  it("Deployment: Replicas / Strategy / Selector", () => {
    const [s, ...rest] = kindSections("Deployment", "apps/v1", {
      spec: { replicas: 2, strategy: { type: "RollingUpdate" }, selector: { matchLabels: { app: "web", tier: "fe" } } },
      status: { updatedReplicas: 2, readyReplicas: 2 },
    });
    expect(rest).toEqual([]);
    expect(s?.id).toBe("deployment");
    expect(rowOf(s!, "Replicas")?.value).toBe("2 desired, 2 updated, 2 ready, 0 unavailable");
    expect(rowOf(s!, "Strategy")?.value).toBe("RollingUpdate");
    expect(rowOf(s!, "Selector")?.value).toBe("app=web, tier=fe");
  });

  it("Service: Type / Cluster IP / one Port row per port / Selector / Session affinity", () => {
    const [s] = kindSections("Service", "v1", {
      spec: {
        type: "ClusterIP",
        clusterIP: "10.0.0.7",
        clusterIPs: ["10.0.0.7"],
        ports: [
          { name: "http", port: 80, protocol: "TCP", targetPort: 8080 },
          { port: 53, protocol: "UDP", targetPort: "dns" },
        ],
        selector: { app: "web" },
        sessionAffinity: "None",
      },
    });
    expect(s?.id).toBe("service");
    expect(rowOf(s!, "Type")?.value).toBe("ClusterIP");
    expect(rowOf(s!, "Cluster IP")?.value).toBe("10.0.0.7");
    const ports = s!.rows.filter((r) => r.label === "Port");
    expect(ports.map((r) => r.value)).toEqual(["http 80/TCP → 8080", "53/UDP → dns"]);
    expect(rowOf(s!, "Selector")?.value).toBe("app=web");
    expect(rowOf(s!, "Session affinity")?.value).toBe("None");
  });

  it("ConfigMap: sorted key chips from data + binaryData, hint, NO values", () => {
    const [s] = kindSections("ConfigMap", "v1", { data: { b: "VALUE-B", a: "VALUE-A" }, binaryData: { c: "QUJD" } });
    expect(s?.id).toBe("configmap");
    expect(rowOf(s!, "Keys")?.chips).toEqual(["a", "b", "c"]);
    expect(s?.notice).toBe("Read-only. Open YAML to see values.");
    const flat = JSON.stringify(s);
    for (const v of ["VALUE-A", "VALUE-B", "QUJD"]) expect(flat).not.toContain(v);
  });

  it("Secret: Type + key chips + notice; values never appear even if unmasked", () => {
    const [s] = kindSections("Secret", "v1", { type: "Opaque", data: { token: "c3VwZXItc2VjcmV0", user: "YWRtaW4=" } });
    expect(s?.id).toBe("secret");
    expect(rowOf(s!, "Type")?.value).toBe("Opaque");
    expect(rowOf(s!, "Keys")?.chips).toEqual(["token", "user"]);
    expect(s?.notice).toBe("Secret values are hidden. Only key names are shown.");
    const flat = JSON.stringify(s);
    for (const v of ["c3VwZXItc2VjcmV0", "YWRtaW4=", "super-secret"]) expect(flat).not.toContain(v);
  });

  it("Node: Conditions chips, Taints, Addresses, OS/Kubelet/Runtime, Capacity/Allocatable", () => {
    const [s] = kindSections("Node", "v1", {
      spec: { taints: [{ key: "dedicated", value: "gpu", effect: "NoSchedule" }, { key: "spot", effect: "PreferNoSchedule" }] },
      status: {
        conditions: [{ type: "Ready", status: "False" }, { type: "MemoryPressure", status: "False" }],
        addresses: [{ type: "InternalIP", address: "10.0.0.1" }],
        nodeInfo: { osImage: "Ubuntu 24.04", kubeletVersion: "v1.31.2", containerRuntimeVersion: "containerd://1.7.2" },
        capacity: { cpu: "4", memory: "8Gi" },
        allocatable: { cpu: "3900m", memory: "7Gi" },
      },
    });
    expect(s?.id).toBe("node");
    expect(rowOf(s!, "Conditions")?.chips).toEqual(["Ready=False", "MemoryPressure=False"]);
    expect(rowOf(s!, "Taints")?.chips).toEqual(["dedicated=gpu:NoSchedule", "spot:PreferNoSchedule"]);
    expect(rowOf(s!, "Addresses")?.value).toBe("InternalIP 10.0.0.1");
    expect(rowOf(s!, "OS")?.value).toBe("Ubuntu 24.04");
    expect(rowOf(s!, "Kubelet")?.value).toBe("v1.31.2");
    expect(rowOf(s!, "Runtime")?.value).toBe("containerd://1.7.2");
    expect(rowOf(s!, "Capacity")?.value).toBe("cpu 4, memory 8Gi");
    expect(rowOf(s!, "Allocatable")?.value).toBe("cpu 3900m, memory 7Gi");
  });

  it("gates on kind AND group: a CRD named Service/Secret/Deployment gets none", () => {
    expect(kindSections("Service", "example.com/v1", { spec: {} })).toEqual([]);
    expect(kindSections("Secret", "example.com/v1", { data: { k: "v" } })).toEqual([]);
    expect(kindSections("Deployment", "v1", { spec: {} })).toEqual([]);
    expect(kindSections("Certificate", "cert-manager.io/v1", { spec: {} })).toEqual([]);
  });

  it("hostile / missing fields never throw; text is sanitized", () => {
    expect(() => kindSections("Deployment", "apps/v1", {})).not.toThrow();
    expect(() => kindSections("Service", "v1", { spec: { ports: "x", selector: 3, clusterIPs: [1, null] } })).not.toThrow();
    const [s] = kindSections("ConfigMap", "v1", { data: { "k‮e": "v" } });
    expect(rowOf(s!, "Keys")?.chips?.[0]).toBe("ke");
  });
});

type N = { children?: N[] };
const countNodes = (ns: N[]): number => ns.reduce((n, x) => n + 1 + countNodes(x.children ?? []), 0);
const depthOf = (ns: N[]): number => (ns.length === 0 ? 0 : 1 + Math.max(...ns.map((x) => depthOf(x.children ?? []))));

describe("buildTree", () => {
  it("non-container or empty input => null", () => {
    for (const v of ["x", 3, null, undefined, true, {}, []]) expect(buildTree(v)).toBeNull();
  });

  it("objects {n}, arrays [n], leaves stringified", () => {
    const t = buildTree({ replicas: 2, paused: false, none: null, ports: [80, 443], tpl: { a: "x" } });
    expect(t?.more).toBe(0);
    const by = Object.fromEntries(t!.nodes.map((n) => [n.key, n]));
    expect(by.replicas).toMatchObject({ kind: "leaf", value: "2" });
    expect(by.paused).toMatchObject({ kind: "leaf", value: "false" });
    expect(by.none).toMatchObject({ kind: "leaf", value: "null" });
    expect(by.ports).toMatchObject({ kind: "array", count: 2 });
    expect(by.ports?.children?.map((c) => [c.key, c.value])).toEqual([["0", "80"], ["1", "443"]]);
    expect(by.tpl).toMatchObject({ kind: "object", count: 1 });
  });

  it("string leaves capped at 512 and sanitized", () => {
    const t = buildTree({ s: "a".repeat(2000), b: "x‮y" });
    const by = Object.fromEntries(t!.nodes.map((n) => [n.key, n]));
    expect(by.s?.value?.length).toBe(TREE_STRING_MAX);
    expect(by.b?.value).toBe("xy");
  });

  it("200-node cap: 250 leaves => 200 nodes + more 50", () => {
    const obj = Object.fromEntries(Array.from({ length: 250 }, (_, i) => [`k${i}`, i]));
    const t = buildTree(obj);
    expect(t?.nodes).toHaveLength(TREE_MAX_NODES);
    expect(t?.more).toBe(50);
  });

  it("node cap counts descendants (preorder): 150 x {a,b} = 450 nodes => 200 kept, 250 more", () => {
    const wide = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, { a: 1, b: 2 }]));
    const t = buildTree(wide)!;
    expect(countNodes(t.nodes)).toBe(TREE_MAX_NODES);
    expect(t.more).toBe(450 - TREE_MAX_NODES);
  });

  it("depth cap: deepest emitted node is exactly level 6; deep input does not throw", () => {
    let deep: unknown = "leaf";
    for (let i = 0; i < 40; i++) deep = { n: deep };
    const t = buildTree(deep)!;
    expect(depthOf(t.nodes)).toBe(TREE_MAX_DEPTH);
  });

  it("managedFields excluded at any depth; __proto__ is data", () => {
    const t = buildTree(JSON.parse('{"managedFields":[1],"a":{"managedFields":2,"b":1},"__proto__":{"x":1}}'))!;
    expect(t.nodes.map((n) => n.key).sort()).toEqual(["__proto__", "a"]);
    expect(t.nodes.find((n) => n.key === "a")?.children?.map((c) => c.key)).toEqual(["b"]);
    expect(({} as Record<string, unknown>).x).toBeUndefined();
  });
});

describe("genericSections", () => {
  it("CRD: conditions chips (Type=Status) + spec/status trees", () => {
    const g = genericSections("Certificate", "cert-manager.io/v1", {
      spec: { secretName: "tls", dnsNames: ["a.example.com"] },
      status: { conditions: [{ type: "Ready", status: "True", reason: "Issued", message: "ok" }], notAfter: "2027-01-01" },
    });
    expect(g.conditions).toEqual(["Ready=True"]);
    expect(g.spec?.nodes.map((n) => n.key)).toEqual(["secretName", "dnsNames"]);
    expect(g.status?.nodes.map((n) => n.key)).toEqual(["conditions", "notAfter"]);
  });

  it("missing spec/status => null/empty; kinds WITH a section => no generic output", () => {
    expect(genericSections("Foo", "x.io/v1", {})).toEqual({ conditions: [], spec: null, status: null });
    expect(genericSections("Deployment", "apps/v1", { spec: { replicas: 1 } })).toEqual({ conditions: [], spec: null, status: null });
  });
});

describe("parseObjectView carries 21-2d fields", () => {
  const view = (doc: unknown) => ({
    json: JSON.stringify(doc),
    kind: "Deployment",
    apiVersion: "apps/v1",
    masked: false,
    truncated: false,
  });

  it("uid + ownerReferences (sanitized, non-objects skipped) + sections/generic", () => {
    const p = parseObjectView(
      view({
        apiVersion: "apps/v1",
        kind: "Deployment",
        metadata: {
          name: "web",
          uid: "u-1",
          ownerReferences: [
            { apiVersion: "apps/v1", kind: "ReplicaSet", name: "web-abc", uid: "x", controller: true },
            { apiVersion: "v1", kind: "Foo‮", name: "n", controller: false },
            "junk",
            { kind: "NoName" },
          ],
        },
        spec: { replicas: 1 },
      }),
    );
    expect(p.state).toBe("ok");
    if (p.state !== "ok") return;
    expect(p.meta.uid).toBe("u-1");
    expect(p.meta.ownerReferences).toEqual([
      { apiVersion: "apps/v1", kind: "ReplicaSet", name: "web-abc", controller: true },
      { apiVersion: "v1", kind: "Foo", name: "n", controller: false },
    ]);
    expect(p.sections.map((s) => s.id)).toEqual(["deployment"]);
    expect(p.generic).toEqual({ conditions: [], spec: null, status: null });
  });

  it("missing uid/owners => null / []", () => {
    const p = parseObjectView(view({ metadata: { name: "x" } }));
    if (p.state !== "ok") throw new Error("expected ok");
    expect(p.meta.uid).toBeNull();
    expect(p.meta.ownerReferences).toEqual([]);
  });
});
