/**
 * CS-21-2c acceptance - `resourceObjectView` / `resourceObjectEvents` wrappers.
 *
 * Tauri: `commands.resourceObjectView(clusterId, ref)` /
 * `commands.resourceObjectEvents(clusterId, ref)`, IpcError rejects as-is.
 * Mock mode with `VITE_K8X_DEMO` "1"/"true": demo objects as compact JSON
 * (Secret masked) and `demoEvents` (kind from `demoDiscovery()`, never from
 * the caller). Flag unset in mock mode: see tasks.md open question.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, type ObjectView, type ResourceRef } from "./bindings";
import { resourceObjectEvents, resourceObjectView } from "./api";
import { DEMO_GVRS, demoDiscovery, demoTable } from "./mock/demo";
import { demoServedEvents } from "./mock/demoMatrix";
import { DEMO_ANCHOR } from "./mock/demoShared";
import { parseGvrKey } from "./discovery/kinds";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
});

function refOf(gvr: string, namespace: string | null, name: string): ResourceRef {
  const g = parseGvrKey(gvr);
  if (g === null) throw new Error(`bad gvr ${gvr}`);
  return { group: g.group, version: g.version, resource: g.resource, namespace, name };
}
function firstRow(gvr: string) {
  const t = demoTable(gvr);
  if (t === null || t.rows.length === 0) throw new Error(`no rows ${gvr}`);
  return t.rows[0];
}

describe("resourceObjectView - demo mode", () => {
  it.each(["1", "true"])("flag %j: a namespaced demo object is compact JSON with matching kind/apiVersion", async (flag) => {
    vi.stubEnv("VITE_K8X_DEMO", flag);
    const row = firstRow("apps/v1/deployments");
    const v: ObjectView = await resourceObjectView("kind-k8x-test", refOf("apps/v1/deployments", row.namespace, row.name));
    expect(v.kind).toBe("Deployment");
    expect(v.apiVersion).toBe("apps/v1");
    expect(v.masked).toBe(false);
    expect(v.truncated).toBe(false);
    expect(v.json).not.toContain("\n");
    const d = JSON.parse(v.json) as { metadata: { name: string; namespace?: string }; kind: string };
    expect(d.kind).toBe("Deployment");
    expect(d.metadata.name).toBe(row.name);
    expect(d.metadata.namespace).toBe(row.namespace);
  });

  it("a cluster-scoped object (namespace null) resolves", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    const row = firstRow("v1/nodes");
    const v = await resourceObjectView("kind-k8x-test", refOf("v1/nodes", null, row.name));
    expect(v.kind).toBe("Node");
    expect((JSON.parse(v.json) as { metadata: { namespace?: string } }).metadata.namespace).toBeUndefined();
  });

  it("every Secret value is <masked> and masked is true", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    const row = firstRow("v1/secrets");
    const v = await resourceObjectView("kind-k8x-test", refOf("v1/secrets", row.namespace, row.name));
    expect(v.masked).toBe(true);
    expect(v.kind).toBe("Secret");
    const d = JSON.parse(v.json) as { data?: Record<string, unknown>; stringData?: Record<string, unknown> };
    for (const m of [d.data, d.stringData]) {
      if (m === undefined) continue;
      for (const val of Object.values(m)) expect(val).toBe("<masked>");
    }
  });

  it("every DEMO_GVRS kind resolves its first row with the discovery kind", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    const info = new Map(demoDiscovery().resources.map((r) => [`${r.group === "" ? "" : r.group + "/"}${r.version}/${r.resource}`, r]));
    for (const gvr of DEMO_GVRS) {
      const row = firstRow(gvr);
      const v = await resourceObjectView("kind-k8x-test", refOf(gvr, row.namespace, row.name));
      expect(v.kind, gvr).toBe(info.get(gvr)?.kind);
    }
  });

  it("an unknown object / hostile resource key rejects (no prototype lookup)", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    await expect(resourceObjectView("kind-k8x-test", refOf("apps/v1/deployments", "checkout", "nope-nope"))).rejects.toMatchObject({ kind: "k8s", code: 404 });
    await expect(
      resourceObjectView("kind-k8x-test", { group: "", version: "v1", resource: "constructor", namespace: null, name: "x" }),
    ).rejects.toMatchObject({ kind: "k8s", code: 404 });
  });

  it("the result is a fresh object each call (mutation does not leak)", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    const row = firstRow("apps/v1/deployments");
    const r = refOf("apps/v1/deployments", row.namespace, row.name);
    const a = await resourceObjectView("kind-k8x-test", r);
    a.json = "mutated";
    expect((await resourceObjectView("kind-k8x-test", r)).json).not.toBe("mutated");
  });
});

describe("resourceObjectEvents - demo mode", () => {
  it("equals demoServedEvents(ns, kind-from-discovery, name) at the demo anchor (zero rebase) for namespaced demo rows; some are non-empty", async () => {
    // CS-54 I-5 (Opus ack): D2 rebases event times to now and failing pods source events from the pod model,
    // so the reference is demoServedEvents with the clock pinned at DEMO_ANCHOR (shift 0).
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(DEMO_ANCHOR));
    vi.stubEnv("VITE_K8X_DEMO", "1");
    const kinds = new Map(demoDiscovery().resources.map((r) => [`${r.group === "" ? "" : r.group + "/"}${r.version}/${r.resource}`, r.kind]));
    let nonEmpty = 0;
    for (const gvr of DEMO_GVRS) {
      const rows = demoTable(gvr)?.rows ?? [];
      for (const row of rows.filter((r) => r.namespace !== null).slice(0, 3)) {
        const got = await resourceObjectEvents("kind-k8x-test", refOf(gvr, row.namespace, row.name));
        const kind = kinds.get(gvr);
        expect(kind, gvr).toBeDefined();
        expect(got, `${gvr}/${row.name}`).toEqual(demoServedEvents(row.namespace ?? "", kind ?? "", row.name));
        if (got.events.length > 0) nonEmpty++;
      }
    }
    expect(nonEmpty).toBeGreaterThan(0);
  });

  it("a cluster-scoped object resolves to an events payload (not a rejection)", async () => {
    vi.stubEnv("VITE_K8X_DEMO", "1");
    const row = firstRow("v1/nodes");
    const got = await resourceObjectEvents("kind-k8x-test", refOf("v1/nodes", null, row.name));
    expect(Array.isArray(got.events)).toBe(true);
    expect(typeof got.truncated).toBe("boolean");
  });
});

describe("resourceObjectView / resourceObjectEvents - Tauri path", () => {
  function asTauri() {
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  }
  const r: ResourceRef = { group: "apps", version: "v1", resource: "deployments", namespace: "checkout", name: "web" };

  it("view: delegates to commands.resourceObjectView and returns the data", async () => {
    asTauri();
    const data: ObjectView = { json: "{}", kind: "Deployment", apiVersion: "apps/v1", masked: false, truncated: false };
    const spy = vi.spyOn(commands, "resourceObjectView").mockResolvedValue({ status: "ok", data });
    expect(await resourceObjectView("c1", r)).toEqual(data);
    expect(spy).toHaveBeenCalledWith("c1", r);
  });

  it("view: an IpcError rejects as-is", async () => {
    asTauri();
    const error = { kind: "notFound", message: "cluster not connected" };
    vi.spyOn(commands, "resourceObjectView").mockResolvedValue({ status: "error", error } as never);
    await expect(resourceObjectView("c1", r)).rejects.toEqual(error);
  });

  it("events: delegates to commands.resourceObjectEvents and returns the data", async () => {
    asTauri();
    const data = { events: [], truncated: false };
    const spy = vi.spyOn(commands, "resourceObjectEvents").mockResolvedValue({ status: "ok", data });
    expect(await resourceObjectEvents("c1", r)).toEqual(data);
    expect(spy).toHaveBeenCalledWith("c1", r);
  });

  it("events: an IpcError rejects as-is", async () => {
    asTauri();
    const error = { kind: "invalid", message: "bad ref" };
    vi.spyOn(commands, "resourceObjectEvents").mockResolvedValue({ status: "error", error } as never);
    await expect(resourceObjectEvents("c1", r)).rejects.toEqual(error);
  });
});
