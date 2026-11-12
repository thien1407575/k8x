/**
 * CS-13a-1 acceptance tests — `discoverResources` / `listResourceTable`
 * adapters in fixture mode (openspec/changes/cs-13a-discovery-generic-table/
 * design.md §UI adapter). No Tauri, no network.
 */
import { describe, expect, it } from "vitest";
import { discoverResources, listResourceTable, type ListTableArgs } from "./api";
import {
  MOCK_DEFAULT_COLUMNS,
  MOCK_DISCOVERY,
  MOCK_EXPIRED_HINT,
  MOCK_RESOURCE_NOT_FOUND_HINT,
  MOCK_TABLES,
} from "./discovery/fixtures";

const CERTS = "cert-manager.io/v1/certificates";

function args(extra: Partial<ListTableArgs> = {}): ListTableArgs {
  return {
    clusterId: "kind-k8x-test",
    group: "cert-manager.io",
    version: "v1",
    resource: "certificates",
    namespace: "checkout",
    allNamespaces: false,
    labelSelector: null,
    fieldSelector: null,
    limit: null,
    continueToken: null,
    ...extra,
  };
}

describe("api.discoverResources — fixture mode", () => {
  it("returns a deep copy of the fixture discovery", async () => {
    const a = await discoverResources("kind-k8x-test");
    expect(a).toEqual(MOCK_DISCOVERY);
    a.resources[0].shortNames.push("mutated");
    a.resources.pop();
    const b = await discoverResources("prod-eu-west", true);
    expect(b).toEqual(MOCK_DISCOVERY);
    expect(MOCK_DISCOVERY.resources[0].shortNames).toEqual(["po"]);
  });

  it("rejects an unknown cluster (or prototype key) with notFound — never auto-connects", async () => {
    for (const id of ["no-such-cluster", "constructor", "__proto__"]) {
      await expect(discoverResources(id)).rejects.toEqual({
        kind: "notFound",
        message: `cluster \`${id}\` is not connected`,
      });
    }
  });
});

describe("api.listResourceTable — fixture mode", () => {
  it("serves one namespace of a CRD table with server columns", async () => {
    const p = await listResourceTable(args());
    expect(Object.keys(p).sort()).toEqual([
      "clusterId",
      "columns",
      "continueToken",
      "gvr",
      "namespace",
      "namespaced",
      "remainingItemCount",
      "resourceVersion",
      "rows",
      "truncatedColumns",
      "truncatedRows",
    ]);
    expect(p).toEqual({
      clusterId: "kind-k8x-test",
      gvr: CERTS,
      namespaced: true,
      namespace: "checkout",
      columns: MOCK_TABLES[CERTS].columns,
      rows: MOCK_TABLES[CERTS].rows.slice(0, 2),
      continueToken: null,
      resourceVersion: "1",
      remainingItemCount: null,
      truncatedRows: false,
      truncatedColumns: false,
    });
    p.rows[0].cells[0] = "mutated";
    expect(MOCK_TABLES[CERTS].rows[0].cells[0]).toBe("checkout-tls");
  });

  it("lists all namespaces, or the default namespace when none is given", async () => {
    const all = await listResourceTable(args({ namespace: null, allNamespaces: true }));
    expect(all.namespace).toBeNull();
    expect(all.rows.map((r) => r.name)).toEqual(["checkout-tls", "checkout-api-tls", "payments-tls"]);
    const dflt = await listResourceTable(args({ namespace: null }));
    expect(dflt.namespace).toBe("default");
    expect(dflt.rows).toEqual([]);
  });

  it("ignores namespace arguments for cluster-scoped kinds", async () => {
    const p = await listResourceTable(args({ group: "", version: "v1", resource: "nodes", namespace: "checkout" }));
    expect(p.gvr).toBe("v1/nodes");
    expect(p.namespaced).toBe(false);
    expect(p.namespace).toBeNull();
    expect(p.rows.map((r) => r.name)).toEqual(["node-eu-1a-1", "node-eu-1a-2"]);
  });

  it("pages with continue tokens", async () => {
    const p1 = await listResourceTable(args({ namespace: null, allNamespaces: true, limit: 2 }));
    expect(p1.rows.map((r) => r.name)).toEqual(["checkout-tls", "checkout-api-tls"]);
    expect(p1.continueToken).toBe("mock-2");
    expect(p1.remainingItemCount).toBe(1);
    const p2 = await listResourceTable(args({ namespace: null, allNamespaces: true, limit: 2, continueToken: "mock-2" }));
    expect(p2.rows.map((r) => r.name)).toEqual(["payments-tls"]);
    expect(p2.continueToken).toBeNull();
    expect(p2.remainingItemCount).toBeNull();
  });

  it("rejects a foreign continue token as expired", async () => {
    for (const token of ["tok", "mock-", "mock-x", "mock--1"]) {
      await expect(listResourceTable(args({ continueToken: token }))).rejects.toEqual({
        kind: "k8s",
        code: 410,
        reason: "Expired",
        hint: MOCK_EXPIRED_HINT,
      });
    }
  });

  it("rejects unknown or non-listable kinds with a typed 404", async () => {
    for (const a of [
      args({ group: "example.io", version: "v9", resource: "certificates" }),
      args({ group: "", version: "v1", resource: "bindings" }),
      args({ group: "", version: "v1", resource: "constructor" }),
    ]) {
      await expect(listResourceTable(a)).rejects.toEqual({
        kind: "k8s",
        code: 404,
        reason: "resource type not found",
        hint: MOCK_RESOURCE_NOT_FOUND_HINT,
      });
    }
  });

  it("serves default columns and no rows for a listable kind without a fixture", async () => {
    const p = await listResourceTable(args({ group: "", version: "v1", resource: "configmaps" }));
    expect(p.columns).toEqual(MOCK_DEFAULT_COLUMNS);
    expect(p.rows).toEqual([]);
    expect(p.gvr).toBe("v1/configmaps");
  });

  it("rejects an unknown cluster with notFound", async () => {
    await expect(listResourceTable(args({ clusterId: "nope" }))).rejects.toMatchObject({ kind: "notFound" });
  });
});
