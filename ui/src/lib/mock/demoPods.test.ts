/**
 * CS-54 54-1 (implementer-owned) — invariants of the one demo pod model (D3):
 * list, table, describe, containers, env and owner all derive from it.
 */
import { describe, expect, it } from "vitest";
import {
  demoPodContainers,
  demoPodDescribe,
  demoPodEnv,
  demoPodListRows,
  demoPodReady,
  demoPodTableRows,
  demoPods,
  findDemoPod,
} from "./demoPods";

describe("demo pod model", () => {
  it("Ready (list rows and table rows) equals ready/total main containers of the describe", () => {
    const listRows = new Map(demoPodListRows().map((r) => [`${r.namespace}/${r.name}`, r]));
    const tableRows = new Map(demoPodTableRows().map((r) => [`${r.namespace}/${r.name}`, r]));
    for (const p of demoPods()) {
      const key = `${p.namespace}/${p.name}`;
      const main = p.describe.containers.filter((c) => c.kind === "main");
      const want = `${main.filter((c) => c.ready).length}/${main.length}`;
      expect(demoPodReady(p), key).toBe(want);
      expect(listRows.get(key)?.ready, key).toBe(want);
      expect(tableRows.get(key)?.cells[1], key).toBe(want);
    }
  });

  it("listPods IP equals the describe podIp for every pod", () => {
    const describeByKey = new Map(demoPods().map((p) => [`${p.namespace}/${p.name}`, p.describe.podIp]));
    for (const r of demoPodListRows()) expect(r.ip, r.name).toBe(describeByKey.get(`${r.namespace}/${r.name}`));
  });

  it("the CrashLoopBackOff pod is 1/2 with the corrected IP", () => {
    const p = findDemoPod("checkout", "checkout-api-7d9f8b6c4-x2k9p");
    expect(p).toBeDefined();
    if (p === undefined) return;
    expect(demoPodReady(p)).toBe("1/2");
    expect(p.describe.podIp).toBe("10.42.3.17");
    expect(p.owner).toEqual({ kind: "ReplicaSet", name: "checkout-api-7d9f8b6c4" });
    expect(p.describe.controlledBy).toEqual(p.owner);
  });

  it("podContainers and env name only containers of the describe", () => {
    for (const p of demoPods()) {
      const pc = demoPodContainers(p.namespace, p.name);
      expect(pc?.containers.map((c) => c.name), p.name).toEqual(p.describe.containers.map((c) => c.name));
      const known = new Set(p.describe.containers.map((c) => `${c.kind}:${c.name}`));
      for (const c of demoPodEnv(p.namespace, p.name)?.containers ?? []) {
        expect(known.has(`${c.kind}:${c.container}`), `${p.name} ${c.kind}:${c.container}`).toBe(true);
      }
    }
  });

  it("the degraded Deployment has three pods, one ready, two crash-looping", () => {
    const pods = demoPods().filter((p) => p.owner.name === "payments-gateway-7d9f6");
    expect(pods.map((p) => p.name).sort()).toEqual([
      "payments-gateway-7d9f6-2xkq8",
      "payments-gateway-7d9f6-h4m2c",
      "payments-gateway-7d9f6-r9vtn",
    ]);
    expect(pods.filter((p) => demoPodReady(p) === "1/1")).toHaveLength(1);
    const crash = pods.filter((p) => p.describe.status === "CrashLoopBackOff");
    expect(crash.map((p) => p.describe.containers[0].restartCount).sort((a, b) => a - b)).toEqual([13, 14]);
  });

  it("pod names are unique per namespace and the describe matches the model identity", () => {
    const seen = new Set<string>();
    for (const p of demoPods()) {
      const key = `${p.namespace}/${p.name}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
      expect(p.describe.name).toBe(p.name);
      expect(p.describe.namespace).toBe(p.namespace);
      expect(demoPodDescribe(p.namespace, p.name)?.podIp).toBe(p.describe.podIp);
    }
  });

  it("env holds no secret value: Secret refs are masked", () => {
    const env = demoPodEnv("checkout", "checkout-api-7d9f8b6c4-x2k9p");
    expect(env).not.toBeNull();
    const all = JSON.stringify(env);
    expect(all).not.toContain("K8X-FAKE-MARKER");
    const secretRows = (env?.containers ?? []).flatMap((c) => c.vars).filter((v) => v.source.type === "secretKey");
    expect(secretRows.length).toBeGreaterThan(0);
    for (const v of secretRows) expect(v.value.type).toBe("masked");
  });

  it("an unknown pod resolves to null everywhere", () => {
    expect(findDemoPod("checkout", "nope")).toBeUndefined();
    expect(demoPodDescribe("checkout", "nope")).toBeNull();
    expect(demoPodContainers("checkout", "nope")).toBeNull();
    expect(demoPodEnv("checkout", "nope")).toBeNull();
  });
});
