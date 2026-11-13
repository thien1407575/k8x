/**
 * CS-13a-2 acceptance — generic resource view model
 * (openspec/changes/cs-13a-2-generic-table/design.md §view.ts; contract in
 * the header of ./view.ts).
 */
import { describe, expect, it } from "vitest";
import type { ResourceTablePage, TableColumn, TableRow } from "../api";
import { EMPTY_FILTER, parseFilter, type FilterAst } from "../filter/parse";
import type { Activity } from "../shell/activity";
import { LARGE_TABLE_THRESHOLD, startTable } from "./table";
import {
  RESOURCE_PAGE_LIMIT,
  describeResourceError,
  emptyText,
  filterResourceRows,
  freshnessText,
  initialLoad,
  listArgsOf,
  loadMoreGate,
  loadMoreText,
  loadReducer,
  missingFilterColumns,
  planResourceFilter,
  resourceTargetOf,
  scopeLabel,
  sortResourceRows,
  wantsAutoPage,
  type OkPlan,
  type ResourceLoad,
  type ResourceTarget,
} from "./view";

const activity = (over: Partial<Activity> = {}): Activity => ({
  id: "a-1",
  kind: "resources",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: "apps/v1/deployments",
  zone: "main",
  pinned: false,
  sessionId: null,
  ...over,
});

const DEPLOY: ResourceTarget = {
  clusterId: "prod-eu-west",
  gvrKey: "apps/v1/deployments",
  group: "apps",
  version: "v1",
  resource: "deployments",
  namespace: "checkout",
};
const CERTS: ResourceTarget = {
  clusterId: "prod-eu-west",
  gvrKey: "cert-manager.io/v1/certificates",
  group: "cert-manager.io",
  version: "v1",
  resource: "certificates",
  namespace: "*",
};

function ast(text: string): FilterAst {
  const r = parseFilter(text);
  if (!r.ok) throw new Error(`fixture filter must parse: ${text}`);
  return r.ast;
}
function okPlan(text: string, target: ResourceTarget = DEPLOY): OkPlan {
  const p = planResourceFilter(ast(text), target);
  expect(p.ok).toBe(true);
  return p as OkPlan;
}

const col = (name: string, priority = 0): TableColumn => ({ name, type: "string", format: "", priority, description: "" });
const COLUMNS = [col("Name"), col("Ready"), col("Status"), col("Image", 1)];
const row = (name: string, namespace: string | null, cells: Array<string | null>, createdAt: string | null = null): TableRow => ({
  uid: `uid-${namespace ?? ""}-${name}`,
  name,
  namespace,
  resourceVersion: "1",
  createdAt,
  cells,
});
const ROWS: TableRow[] = [
  row("web", "checkout", ["web", "3/3", "Available", "acme/web:1"], "2026-11-13T09:00:00Z"),
  row("api", "payments", ["api", "1/2", "Progressing", "acme/api:2"], "2026-11-13T11:50:00Z"),
  row("worker", "checkout", ["worker", "0/1", null, "acme/worker:3"], null),
];
const NOW = Date.parse("2026-11-13T12:00:00Z");

function page(over: Partial<ResourceTablePage> = {}): ResourceTablePage {
  return {
    clusterId: "prod-eu-west",
    gvr: "apps/v1/deployments",
    namespaced: true,
    namespace: "checkout",
    columns: COLUMNS,
    rows: [],
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
    ...over,
  };
}
const manyRows = (n: number, offset = 0) =>
  Array.from({ length: n }, (_, i) => row(`r-${offset + i}`, "checkout", [`r-${offset + i}`, "1/1", "ok", "x"]));

describe("resourceTargetOf", () => {
  it("parses a grouped and a core gvr key, keeping the pinned namespace", () => {
    expect(resourceTargetOf(activity())).toEqual(DEPLOY);
    expect(resourceTargetOf(activity({ target: "v1/nodes", namespace: "*" }))).toEqual({
      clusterId: "prod-eu-west",
      gvrKey: "v1/nodes",
      group: "",
      version: "v1",
      resource: "nodes",
      namespace: "*",
    });
  });

  it("rejects other kinds, bad keys and an empty cluster", () => {
    expect(resourceTargetOf(activity({ kind: "workloads", target: "v1/pods" }))).toBeNull();
    expect(resourceTargetOf(activity({ target: "" }))).toBeNull();
    expect(resourceTargetOf(activity({ target: "apps/v1/Deployments" }))).toBeNull();
    expect(resourceTargetOf(activity({ target: "../../secrets" }))).toBeNull();
    expect(resourceTargetOf(activity({ clusterId: "" }))).toBeNull();
  });
});

describe("planResourceFilter + listArgsOf", () => {
  it("empty filter → the activity pin; all-namespaces pin → allNamespaces", () => {
    expect(planResourceFilter(EMPTY_FILTER, DEPLOY)).toEqual({
      ok: true,
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: null,
      fieldSelector: null,
      terms: [],
      sort: null,
      wide: false,
    });
    const all = planResourceFilter(EMPTY_FILTER, CERTS);
    expect(all).toMatchObject({ ok: true, namespace: null, allNamespaces: true });
  });

  it("-n / -A override the pin; -l, --field-selector, -o wide and terms carry over", () => {
    expect(okPlan("-n payments")).toMatchObject({ namespace: "payments", allNamespaces: false });
    expect(okPlan("-A")).toMatchObject({ namespace: null, allNamespaces: true });
    const p = okPlan("-l app=web --field-selector metadata.name=web -o wide nginx");
    expect(p.labelSelector).toBe("app=web");
    expect(p.fieldSelector).toBe("metadata.name=web");
    expect(p.wide).toBe(true);
    expect(p.terms).toEqual([{ kind: "text", value: "nginx", negate: false }]);
  });

  it("listArgsOf builds the exact wire args with the page limit", () => {
    const p = okPlan("-l tier=db");
    expect(listArgsOf(DEPLOY, p, null)).toEqual({
      clusterId: "prod-eu-west",
      group: "apps",
      version: "v1",
      resource: "deployments",
      namespace: "checkout",
      allNamespaces: false,
      labelSelector: "tier=db",
      fieldSelector: null,
      limit: RESOURCE_PAGE_LIMIT,
      continueToken: null,
    });
    expect(listArgsOf(DEPLOY, p, "tok-2").continueToken).toBe("tok-2");
    expect(RESOURCE_PAGE_LIMIT).toBe(500);
  });

  it("--sort-by: metadata paths are kept, pod-only paths are an error naming the resource", () => {
    expect(okPlan("--sort-by=.metadata.creationTimestamp").sort?.path).toBe(".metadata.creationTimestamp");
    expect(okPlan("--sort-by=.metadata.name").sort?.path).toBe(".metadata.name");
    expect(planResourceFilter(ast("--sort-by=.spec.nodeName"), DEPLOY)).toEqual({
      ok: false,
      message:
        "--sort-by=.spec.nodeName is not supported for deployments — use .metadata.name, .metadata.namespace or .metadata.creationTimestamp",
    });
  });

  it("column comparisons other than age are an error; age comparisons are fine", () => {
    expect(planResourceFilter(ast("restarts>3"), DEPLOY)).toEqual({
      ok: false,
      message: "restarts> is not supported for deployments — use :, = or !=",
    });
    expect(okPlan("age<10m").terms).toHaveLength(1);
  });

  it("CRD field selectors: only metadata.name / metadata.namespace (0 requests otherwise)", () => {
    expect(okPlan("--field-selector metadata.name=a,metadata.namespace!=b", CERTS).fieldSelector).toBe(
      "metadata.name=a,metadata.namespace!=b",
    );
    expect(planResourceFilter(ast("--field-selector spec.secretName=x"), CERTS)).toEqual({
      ok: false,
      message: "--field-selector on cert-manager.io resources supports only metadata.name and metadata.namespace",
    });
    // Built-in groups are passed through — the API server validates.
    expect(okPlan("--field-selector spec.replicas=3").fieldSelector).toBe("spec.replicas=3");
  });
});

describe("filterResourceRows", () => {
  const visible = [0, 1, 2];
  const names = (rows: TableRow[]) => rows.map((r) => r.name);

  it("no terms → the same array", () => {
    expect(filterResourceRows(ROWS, COLUMNS, visible, [], NOW)).toBe(ROWS);
  });

  it("text matches name, namespace or a VISIBLE cell; hidden cells do not count", () => {
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("payments").terms, NOW))).toEqual(["api"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("PROGRESS").terms, NOW))).toEqual(["api"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("acme").terms, NOW))).toEqual([]);
    expect(names(filterResourceRows(ROWS, COLUMNS, [0, 1, 2, 3], ast("acme/web").terms, NOW))).toEqual(["web"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("!checkout").terms, NOW))).toEqual(["api"]);
  });

  it("regex terms; an unsafe regex matches nothing", () => {
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("/^w/").terms, NOW))).toEqual(["web", "worker"]);
    const evil = [{ kind: "regex" as const, source: "(a+)+$", negate: false }];
    expect(filterResourceRows(ROWS, COLUMNS, visible, evil, NOW)).toEqual([]);
  });

  it("column terms map onto table columns by name (case-insensitive), string semantics", () => {
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("status:avail").terms, NOW))).toEqual(["web"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("status=available").terms, NOW))).toEqual(["web"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("status!=Available").terms, NOW))).toEqual([
      "api",
      "worker",
    ]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("ns:pay").terms, NOW))).toEqual(["api"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("name=web").terms, NOW))).toEqual(["web"]);
  });

  it("ready n/n means all ready; negation inverts", () => {
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("ready:n/n").terms, NOW))).toEqual(["web"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("ready!=n/n").terms, NOW))).toEqual(["api", "worker"]);
  });

  it("age compares createdAt with now; unknown createdAt never matches", () => {
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("age<1h").terms, NOW))).toEqual(["api"]);
    expect(names(filterResourceRows(ROWS, COLUMNS, visible, ast("age>1h").terms, NOW))).toEqual(["web"]);
  });

  it("a column absent from the table never matches, even negated, and is reported", () => {
    expect(filterResourceRows(ROWS, COLUMNS, visible, ast("node:x").terms, NOW)).toEqual([]);
    expect(filterResourceRows(ROWS, COLUMNS, visible, ast("!node:x").terms, NOW)).toEqual([]);
    expect(missingFilterColumns(ast("node:x ip=1 status:a name:b node:y").terms, COLUMNS)).toEqual(["node", "ip"]);
    expect(missingFilterColumns(ast("age>1m ns:x").terms, COLUMNS)).toEqual([]);
  });

  it("never mutates its inputs", () => {
    const rows = structuredClone(ROWS);
    const before = structuredClone(rows);
    filterResourceRows(rows, COLUMNS, visible, ast("web").terms, NOW);
    sortResourceRows(rows, { path: ".metadata.name", column: "name" });
    expect(rows).toEqual(before);
  });
});

describe("sortResourceRows", () => {
  const names = (rows: TableRow[]) => rows.map((r) => r.name);
  it("null → same array; name / namespace / creationTimestamp (oldest first, unknown last)", () => {
    expect(sortResourceRows(ROWS, null)).toBe(ROWS);
    expect(names(sortResourceRows(ROWS, { path: ".metadata.name", column: "name" }))).toEqual(["api", "web", "worker"]);
    expect(names(sortResourceRows(ROWS, { path: ".metadata.namespace", column: "namespace" }))).toEqual([
      "web",
      "worker",
      "api",
    ]);
    expect(names(sortResourceRows(ROWS, { path: ".metadata.creationTimestamp", column: "age" }))).toEqual([
      "web",
      "api",
      "worker",
    ]);
  });
});

describe("loadReducer", () => {
  const started = (s: ResourceLoad = initialLoad(), keep = false) => loadReducer(s, { type: "start", keep });

  it("start → first page → ready", () => {
    const s1 = started();
    expect(s1).toMatchObject({ gen: 1, phase: "loading", pending: "first", table: null, error: null });
    const s2 = loadReducer(s1, { type: "page", gen: 1, page: page({ rows: ROWS }), atMs: 42 });
    expect(s2.phase).toBe("ready");
    expect(s2.pending).toBeNull();
    expect(s2.fetchedAtMs).toBe(42);
    expect(s2.table?.rows.map((r) => r.name)).toEqual(["web", "api", "worker"]);
  });

  it("drops responses of an older generation and unexpected responses", () => {
    const s1 = started();
    const s2 = started(s1); // Refresh before the first page arrived
    expect(loadReducer(s2, { type: "page", gen: 1, page: page({ rows: ROWS }), atMs: 1 })).toBe(s2);
    expect(loadReducer(s2, { type: "failed", gen: 1, error: "x" })).toBe(s2);
    const ready = loadReducer(s2, { type: "page", gen: 2, page: page(), atMs: 1 });
    expect(loadReducer(ready, { type: "page", gen: 2, page: page({ rows: ROWS }), atMs: 2 })).toBe(ready);
  });

  it("next appends one page; Refresh keeps rows on screen; a scope change clears them", () => {
    const first = loadReducer(started(), {
      type: "page",
      gen: 1,
      page: page({ rows: manyRows(500), continueToken: "t1" }),
      atMs: 1,
    });
    const asking = loadReducer(first, { type: "next" });
    expect(asking.pending).toBe("next");
    expect(loadReducer(asking, { type: "next" })).toBe(asking); // one in flight
    const second = loadReducer(asking, {
      type: "page",
      gen: 1,
      page: page({ rows: manyRows(500, 500), continueToken: null }),
      atMs: 9,
    });
    expect(second.table?.rows).toHaveLength(1000);
    expect(second.fetchedAtMs).toBe(1);
    expect(loadReducer(second, { type: "next" })).toBe(second); // no continue token
    expect(started(second, true).table).toBe(second.table);
    expect(started(second, false).table).toBeNull();
  });

  it("first-page failure → error phase; next-page failure keeps rows", () => {
    const failed = loadReducer(started(), { type: "failed", gen: 1, error: { kind: "k8s", code: 403 } });
    expect(failed).toMatchObject({ phase: "error", table: null, pending: null });
    const first = loadReducer(started(), {
      type: "page",
      gen: 1,
      page: page({ rows: ROWS, continueToken: "t1" }),
      atMs: 1,
    });
    const lost = loadReducer(loadReducer(first, { type: "next" }), { type: "failed", gen: 1, error: "gone" });
    expect(lost.phase).toBe("ready");
    expect(lost.table?.rows).toHaveLength(3);
    expect(lost.error).toBe("gone");
    expect(loadReducer(lost, { type: "next" })).toBe(lost); // error blocks paging until reload
  });

  it("UXR-10: auto-page below the threshold, then a Load more gate", () => {
    const at = (n: number, token: string | null, remaining: number | null = null): ResourceLoad => ({
      ...initialLoad(),
      gen: 1,
      phase: "ready",
      table: startTable(page({ rows: manyRows(n), continueToken: token, remainingItemCount: remaining })),
    });
    expect(wantsAutoPage(at(500, "t"))).toBe(true);
    expect(loadMoreGate(at(500, "t"))).toBeNull();
    expect(wantsAutoPage(at(LARGE_TABLE_THRESHOLD, "t", 750))).toBe(false);
    expect(loadMoreGate(at(LARGE_TABLE_THRESHOLD, "t", 750))).toEqual({ loaded: 2000, remaining: 750 });
    expect(wantsAutoPage(at(500, null))).toBe(false);
    expect(loadMoreGate(at(2500, null))).toBeNull();
    expect(wantsAutoPage({ ...at(500, "t"), pending: "next" })).toBe(false);
    expect(loadMoreGate({ ...at(2000, "t"), error: "x" })).toBeNull();
  });
});

describe("texts", () => {
  it("describeResourceError maps every IpcError kind and never reads Error.message", () => {
    expect(
      describeResourceError({ kind: "k8s", code: 404, reason: "resource type not found", hint: "refresh it" }, DEPLOY),
    ).toEqual({
      kind: "gvrNotFound",
      title: "Resource type apps/v1/deployments not found",
      lines: ["refresh it"],
      action: "refreshDiscovery",
    });
    expect(describeResourceError({ kind: "k8s", code: 403, reason: "Forbidden", hint: "ask for list" }, DEPLOY)).toEqual({
      kind: "forbidden",
      title: "Forbidden — cannot list deployments",
      lines: ["Kubernetes API error 403 · Forbidden", "ask for list"],
      action: "retry",
    });
    expect(describeResourceError({ kind: "k8s", code: 410, reason: "Expired", hint: "reload" }, DEPLOY)).toMatchObject({
      kind: "expired",
      title: "The list changed while loading more rows",
      action: "reload",
    });
    expect(describeResourceError({ kind: "k8s", code: 0, reason: "BadRequest", hint: "bad selector" }, DEPLOY)).toEqual({
      kind: "selector",
      title: "The server rejected the filter",
      lines: ["BadRequest — bad selector"],
      action: null,
    });
    expect(describeResourceError({ kind: "k8s", code: 500, reason: "http 500", hint: "h" }, DEPLOY)).toEqual({
      kind: "other",
      title: "Cannot list deployments",
      lines: ["Kubernetes API error 500 · http 500", "h"],
      action: "retry",
    });
    expect(describeResourceError({ kind: "notFound", message: "cluster `x` is not connected" }, DEPLOY)).toEqual({
      kind: "notConnected",
      title: "Cluster not connected",
      lines: ["cluster `x` is not connected"],
      action: null,
    });
    expect(describeResourceError({ kind: "auth", message: "token expired" }, DEPLOY)).toMatchObject({
      title: "Authentication failed",
      lines: ["token expired", "Refresh your kubeconfig credentials (token/exec plugin), then try again."],
      action: "retry",
    });
    expect(describeResourceError({ kind: "invalid", message: "labelSelector: bad" }, DEPLOY)).toEqual({
      kind: "other",
      title: "Cannot list deployments",
      lines: ["labelSelector: bad"],
      action: null,
    });
    expect(describeResourceError(new Error("SECRET body text"), DEPLOY)).toEqual({
      kind: "other",
      title: "Cannot list deployments",
      lines: ["request failed"],
      action: "retry",
    });
  });

  it("emptyText / scopeLabel follow the scope of the loaded table", () => {
    expect(emptyText(DEPLOY, { namespaced: true, namespace: "checkout" })).toBe("No deployments in namespace checkout");
    expect(emptyText(DEPLOY, { namespaced: true, namespace: null })).toBe("No deployments in any namespace");
    expect(emptyText({ ...DEPLOY, resource: "nodes" }, { namespaced: false, namespace: null })).toBe("No nodes");
    expect(scopeLabel({ namespaced: true, namespace: "checkout" })).toBe("namespace: checkout");
    expect(scopeLabel({ namespaced: true, namespace: null })).toBe("all namespaces");
    expect(scopeLabel({ namespaced: false, namespace: null })).toBe("cluster-scoped");
  });

  it("freshnessText and loadMoreText", () => {
    expect(freshnessText(null, NOW)).toBe("");
    expect(freshnessText(NOW, NOW + 999)).toBe("updated 0s ago");
    expect(freshnessText(NOW, NOW + 59_000)).toBe("updated 59s ago");
    expect(freshnessText(NOW, NOW + 125_000)).toBe("updated 2m ago");
    expect(freshnessText(NOW, NOW + 7_300_000)).toBe("updated 2h ago");
    expect(freshnessText(NOW, NOW - 5_000)).toBe("updated 0s ago");
    expect(loadMoreText({ loaded: 2000, remaining: 750 })).toBe("Showing 2000 rows — about 750 more");
    expect(loadMoreText({ loaded: 2500, remaining: null })).toBe("Showing 2500 rows — more available");
  });
});
