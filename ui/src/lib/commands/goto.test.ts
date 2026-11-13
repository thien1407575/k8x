/**
 * CS-16b acceptance — go-to grammar, object lists, scheduling
 * (ui-shell §5.1 UXR-26/27, UXR-10, UXR-21;
 * openspec/changes/cs-16b-resource-goto/design.md §goto.ts).
 */
import { describe, expect, it } from "vitest";
import { buildKindIndex } from "../discovery/kinds";
import { MOCK_DISCOVERY } from "../discovery/fixtures";
import type { ResourceTablePage, TableColumn, TableRow } from "../api";
import type { PodRow_Serialize as PodRow } from "../bindings";
import {
  GOTO_KINDS,
  GOTO_MAX_IN_FLIGHT,
  GOTO_MAX_LISTS,
  GOTO_PAGE_LIMIT,
  MAX_GOTO_LEN,
  SECRETS_GVR,
  isGvrLike,
  nextObjectLoads,
  objectListKey,
  objectRequests,
  objectsFromPods,
  objectsFromTablePage,
  parseGoto,
  type ObjectListRequest,
  type ObjectLoad,
  type ObjectQuery,
} from "./goto";

const INDEX = buildKindIndex(MOCK_DISCOVERY);

const q = (over: Partial<ObjectQuery> = {}): ObjectQuery => ({
  kindToken: null,
  name: "",
  namespace: null,
  context: null,
  exact: false,
  bare: false,
  ...over,
});
const ok = (over: Partial<ObjectQuery>) => ({ ok: true, query: q(over) });
const err = (message: string) => ({ ok: false, message });
const req = (gvr: string, namespace: string | null = "checkout", allNamespaces = false): ObjectListRequest => ({
  gvr,
  namespace,
  allNamespaces,
});

describe("constants (frozen — UXR-10 budget)", () => {
  it("searches the common kinds, never Secrets, within the 2 000-row gate", () => {
    expect([...GOTO_KINDS]).toEqual([
      "v1/pods",
      "apps/v1/deployments",
      "apps/v1/statefulsets",
      "apps/v1/daemonsets",
      "v1/services",
      "networking.k8s.io/v1/ingresses",
      "v1/configmaps",
      "batch/v1/jobs",
      "batch/v1/cronjobs",
    ]);
    expect(GOTO_KINDS as readonly string[]).not.toContain(SECRETS_GVR);
    expect(GOTO_KINDS.length * GOTO_PAGE_LIMIT).toBeLessThanOrEqual(2000);
    expect(GOTO_MAX_IN_FLIGHT).toBe(3);
    expect(GOTO_MAX_LISTS).toBe(18);
  });
});

describe("isGvrLike", () => {
  it("recognises gvr keys, not kind/name", () => {
    expect(isGvrLike("v1/pods")).toBe(true);
    expect(isGvrLike("v2beta1/things")).toBe(true);
    expect(isGvrLike("apps/v1/deployments")).toBe(true);
    expect(isGvrLike("deploy/api")).toBe(false);
    expect(isGvrLike("pod/v1")).toBe(false);
    expect(isGvrLike("nginx")).toBe(false);
    expect(isGvrLike("web/deploy/api")).toBe(false);
    expect(isGvrLike("cert-manager.io/v1/certificates")).toBe(true);
  });
});

describe("parseGoto — plain (Ctrl+P, no prefix)", () => {
  it("empty is null; a bare word is a name AND a kind search", () => {
    expect(parseGoto("", "plain")).toBeNull();
    expect(parseGoto("   ", "plain")).toBeNull();
    expect(parseGoto("nginx", "plain")).toEqual(ok({ name: "nginx", bare: true }));
    expect(parseGoto("  Nginx-ABC ", "plain")).toEqual(ok({ name: "Nginx-ABC", bare: true }));
  });

  it("<kind> <name> narrows to a kind (kind lowercased, name kept)", () => {
    expect(parseGoto("po nginx", "plain")).toEqual(ok({ kindToken: "po", name: "nginx" }));
    expect(parseGoto("Deploy  api", "plain")).toEqual(ok({ kindToken: "deploy", name: "api" }));
  });

  it("namespace flags in any position", () => {
    expect(parseGoto("-n prod api", "plain")).toEqual(ok({ name: "api", namespace: "prod" }));
    expect(parseGoto("api -n prod", "plain")).toEqual(ok({ name: "api", namespace: "prod" }));
    expect(parseGoto("api --namespace prod", "plain")).toEqual(ok({ name: "api", namespace: "prod" }));
    expect(parseGoto("api -n=prod", "plain")).toEqual(ok({ name: "api", namespace: "prod" }));
    expect(parseGoto("api --namespace=prod", "plain")).toEqual(ok({ name: "api", namespace: "prod" }));
    expect(parseGoto("api -A", "plain")).toEqual(ok({ name: "api", namespace: "*" }));
    expect(parseGoto("--all-namespaces deploy api", "plain")).toEqual(
      ok({ kindToken: "deploy", name: "api", namespace: "*" }),
    );
    expect(parseGoto("-n prod", "plain")).toEqual(ok({ namespace: "prod" }));
  });

  it("flag errors never echo the input", () => {
    expect(parseGoto("api -n", "plain")).toEqual(err("expected a namespace after -n"));
    expect(parseGoto("api -n Bad_NS", "plain")).toEqual(err("not a valid namespace name"));
    expect(parseGoto("api -n a -n b", "plain")).toEqual(err("conflicting namespace flags"));
    expect(parseGoto("api -n a -A", "plain")).toEqual(err("conflicting namespace flags"));
    expect(parseGoto("api --context prod", "plain")).toEqual(err("unknown flag"));
    expect(parseGoto("api --kubeconfig=/x", "plain")).toEqual(err("unknown flag"));
    expect(parseGoto("a b c", "plain")).toEqual(err("expected [kind] name"));
  });

  it("pasted kubectl kind/name opens directly", () => {
    expect(parseGoto("pod/nginx-abc -n web", "plain")).toEqual(
      ok({ kindToken: "pod", name: "nginx-abc", namespace: "web", exact: true }),
    );
    expect(parseGoto("deployment.apps/api", "plain")).toEqual(
      ok({ kindToken: "deployment.apps", name: "api", exact: true }),
    );
    expect(parseGoto("clusterrole/system:aggregate-to-admin", "plain")).toEqual(
      ok({ kindToken: "clusterrole", name: "system:aggregate-to-admin", exact: true }),
    );
  });

  it("gvr keys stay a resource-type search (CS-16a) unless flags are added", () => {
    expect(parseGoto("v1/pods", "plain")).toBeNull();
    expect(parseGoto("apps/v1/deployments", "plain")).toBeNull();
    expect(parseGoto("v1/pods -n x", "plain")).toEqual(err("expected [kind] name"));
  });

  it("ctx/ns/kind/name is parsed from the right (context names may contain /)", () => {
    expect(parseGoto("prod-eu-west/checkout/deploy/payments", "plain")).toEqual(
      ok({ kindToken: "deploy", name: "payments", namespace: "checkout", context: "prod-eu-west", exact: true }),
    );
    expect(
      parseGoto("arn:aws:eks:eu-west-1:123456789012:cluster/prod/web/pod/nginx-abc", "plain"),
    ).toEqual(
      ok({
        kindToken: "pod",
        name: "nginx-abc",
        namespace: "web",
        context: "arn:aws:eks:eu-west-1:123456789012:cluster/prod",
        exact: true,
      }),
    );
    expect(parseGoto("Prod/web/POD/nginx", "plain")).toEqual(
      ok({ kindToken: "pod", name: "nginx", namespace: "web", context: "Prod", exact: true }),
    );
  });

  it("malformed paths are errors", () => {
    const PATH = "expected kind/name or context/namespace/kind/name";
    expect(parseGoto("deploy/", "plain")).toEqual(err(PATH));
    expect(parseGoto("/api", "plain")).toEqual(err(PATH));
    expect(parseGoto("web/deploy/api", "plain")).toEqual(err(PATH));
    expect(parseGoto("ctx/Bad_NS/pod/x", "plain")).toEqual(err("not a valid namespace name"));
    expect(parseGoto("ctx/web/pod/x -n other", "plain")).toEqual(err("conflicting namespace flags"));
    expect(parseGoto("po a/b", "plain")).toEqual(err("expected [kind] name"));
  });

  it("rejects control characters and over-long input without echoing it", () => {
    expect(parseGoto("nginx\u001b[2J", "plain")).toEqual(err("invalid character"));
    expect(parseGoto("ngi\u0085nx", "plain")).toEqual(err("invalid character"));
    expect(parseGoto("a".repeat(MAX_GOTO_LEN + 1), "plain")).toEqual(err("query too long"));
    expect(parseGoto("a".repeat(MAX_GOTO_LEN), "plain")).toEqual(ok({ name: "a".repeat(MAX_GOTO_LEN), bare: true }));
  });
});

describe("parseGoto — jump (text after `:`)", () => {
  it("the first word is always the kind", () => {
    expect(parseGoto("po nginx", "jump")).toEqual(ok({ kindToken: "po", name: "nginx" }));
    expect(parseGoto("po -n web", "jump")).toEqual(ok({ kindToken: "po", namespace: "web" }));
    expect(parseGoto("deploy/api", "jump")).toEqual(ok({ kindToken: "deploy", name: "api", exact: true }));
    expect(parseGoto("apps/v1/deployments -n x", "jump")).toEqual(err("expected [kind] name"));
  });
});

describe("objectRequests", () => {
  it("a bare name lists the common kinds the cluster serves, in order, in the namespace", () => {
    const r = objectRequests(q({ name: "nginx", bare: true }), INDEX, "checkout");
    // MOCK_DISCOVERY has no daemonsets / cronjobs → skipped.
    expect(r).toEqual([
      req("v1/pods"),
      req("apps/v1/deployments"),
      req("apps/v1/statefulsets"),
      req("v1/services"),
      req("networking.k8s.io/v1/ingresses"),
      req("v1/configmaps"),
      req("batch/v1/jobs"),
    ]);
    expect(r.map((x) => x.gvr)).not.toContain(SECRETS_GVR);
  });

  it("before discovery only pods (the cache) are searched", () => {
    expect(objectRequests(q({ name: "nginx", bare: true }), null, "checkout")).toEqual([req("v1/pods")]);
  });

  it("short names, exact queries and a missing namespace need no list", () => {
    expect(objectRequests(q({ name: "n", bare: true }), INDEX, "checkout")).toEqual([]);
    expect(objectRequests(q({ kindToken: "pod", name: "x", exact: true }), INDEX, "checkout")).toEqual([]);
    expect(objectRequests(q({ name: "nginx", bare: true }), INDEX, null)).toEqual([]);
  });

  it("-n and -A override the namespace", () => {
    expect(objectRequests(q({ name: "api", namespace: "prod" }), INDEX, "checkout")[0]).toEqual(req("v1/pods", "prod"));
    expect(objectRequests(q({ name: "api", namespace: "*" }), INDEX, "checkout")[0]).toEqual(req("v1/pods", null, true));
  });

  it("an explicit kind lists only that kind (any listable kind, Secrets by name only)", () => {
    expect(objectRequests(q({ kindToken: "po" }), null, "checkout")).toEqual([req("v1/pods")]);
    expect(objectRequests(q({ kindToken: "deploy", name: "a" }), INDEX, "checkout")).toEqual([req("apps/v1/deployments")]);
    expect(objectRequests(q({ kindToken: "secret", name: "db" }), INDEX, "checkout")).toEqual([req(SECRETS_GVR)]);
    expect(objectRequests(q({ kindToken: "no", name: "eu" }), INDEX, "checkout")).toEqual([req("v1/nodes", null, false)]);
    expect(objectRequests(q({ kindToken: "deploy" }), null, "checkout")).toEqual([]);
    expect(objectRequests(q({ kindToken: "qqqzzz", name: "a" }), INDEX, "checkout")).toEqual([]);
  });

  it("ambiguous kinds resolve to at most 3 kinds", () => {
    const r = objectRequests(q({ kindToken: "certificate", name: "tls" }), INDEX, "checkout");
    expect(r.map((x) => x.gvr)).toEqual(["cert-manager.io/v1/certificates", "example.io/v2/certificates"]);
  });
});

describe("nextObjectLoads (fan-out cap)", () => {
  // Literal wanted lists (independent of objectRequests).
  const wanted: ObjectListRequest[] = [
    req("v1/pods"),
    req("apps/v1/deployments"),
    req("apps/v1/statefulsets"),
    req("v1/services"),
    req("networking.k8s.io/v1/ingresses"),
  ];
  const loading = (r: ObjectListRequest): [string, ObjectLoad] => [objectListKey(r), { request: r, state: "loading" }];
  const done = (r: ObjectListRequest): [string, ObjectLoad] => [
    objectListKey(r),
    { request: r, state: "ok", list: { entries: [], truncated: false } },
  ];

  it("starts at most GOTO_MAX_IN_FLIGHT, in wanted order", () => {
    expect(nextObjectLoads(wanted, new Map(), 0)).toEqual(wanted.slice(0, 3));
  });

  it("fills free slots, skipping started keys", () => {
    const loads = new Map([done(wanted[0]), loading(wanted[1]), loading(wanted[2])]);
    expect(nextObjectLoads(wanted, loads, 3)).toEqual([wanted[3]]);
    expect(nextObjectLoads(wanted, new Map([...loads, loading(wanted[3])]), 4)).toEqual([]);
  });

  it("never two requests in flight for one kind (scope changed mid-load)", () => {
    const other = wanted.map((r) => req(r.gvr, "prod"));
    const loads = new Map([loading(wanted[0])]);
    expect(nextObjectLoads(other, loads, 1).map((r) => r.gvr)).toEqual(["apps/v1/deployments", "apps/v1/statefulsets"]);
  });

  it("stops at GOTO_MAX_LISTS per palette opening", () => {
    expect(nextObjectLoads(wanted, new Map(), GOTO_MAX_LISTS - 1)).toEqual([wanted[0]]);
    expect(nextObjectLoads(wanted, new Map(), GOTO_MAX_LISTS)).toEqual([]);
  });
});

const col = (name: string): TableColumn => ({ name, type: "string", format: "", priority: 0, description: "" });
const trow = (name: string, namespace: string | null, cells: Array<string | null>): TableRow => ({
  uid: `u-${name}`,
  name,
  namespace,
  resourceVersion: "1",
  createdAt: null,
  cells,
});
function page(over: Partial<ResourceTablePage>): ResourceTablePage {
  return {
    clusterId: "prod-eu-west",
    gvr: "apps/v1/deployments",
    namespaced: true,
    namespace: "checkout",
    columns: [col("Name"), col("Ready"), col("Age")],
    rows: [],
    continueToken: null,
    resourceVersion: "1",
    remainingItemCount: null,
    truncatedRows: false,
    truncatedColumns: false,
    ...over,
  };
}

describe("objectsFromTablePage", () => {
  const expect_ = { clusterId: "prod-eu-west", gvr: "apps/v1/deployments" };

  it("keeps name, namespace and the Status / Phase / Ready cell", () => {
    const list = objectsFromTablePage(page({ rows: [trow("api", "checkout", ["api", "3/3", "1d"])] }), expect_);
    expect(list).toEqual({
      entries: [{ gvr: "apps/v1/deployments", namespace: "checkout", name: "api", status: "3/3" }],
      truncated: false,
    });
    const pods = objectsFromTablePage(
      page({
        gvr: "v1/pods",
        columns: [col("Name"), col("Ready"), col("STATUS"), col("Phase")],
        rows: [trow("p", "checkout", ["p", "1/1", "Running", "x"]), trow("q", "checkout", ["q", "0/1", null, "y"])],
      }),
      { clusterId: "prod-eu-west", gvr: "v1/pods" },
    );
    expect(pods?.entries.map((e) => e.status)).toEqual(["Running", ""]);
    const none = objectsFromTablePage(page({ columns: [col("Name")], rows: [trow("a", "checkout", ["a"])] }), expect_);
    expect(none?.entries[0].status).toBe("");
  });

  it("Secrets: names only — cells are never read (UXR-21)", () => {
    const list = objectsFromTablePage(
      page({
        gvr: SECRETS_GVR,
        columns: [col("Name"), col("Status"), col("Data")],
        rows: [trow("db-creds", "checkout", ["db-creds", "s3cr3t-VALUE", "c2VjcmV0"])],
      }),
      { clusterId: "prod-eu-west", gvr: SECRETS_GVR },
    );
    expect(list?.entries).toEqual([{ gvr: SECRETS_GVR, namespace: "checkout", name: "db-creds", status: "" }]);
    expect(Object.keys(list?.entries[0] ?? {}).sort()).toEqual(["gvr", "name", "namespace", "status"]);
    expect(JSON.stringify(list)).not.toContain("s3cr3t");
    expect(JSON.stringify(list)).not.toContain("c2VjcmV0");
  });

  it("drops pages of another cluster or kind (late / foreign)", () => {
    expect(objectsFromTablePage(page({ clusterId: "kind-k8x-test" }), expect_)).toBeNull();
    expect(objectsFromTablePage(page({ gvr: "v1/services" }), expect_)).toBeNull();
  });

  it("one page only: truncated when the server has more", () => {
    expect(objectsFromTablePage(page({ continueToken: "c1" }), expect_)?.truncated).toBe(true);
    expect(objectsFromTablePage(page({ truncatedRows: true }), expect_)?.truncated).toBe(true);
    const many = Array.from({ length: GOTO_PAGE_LIMIT + 5 }, (_, i) => trow(`r-${i}`, "checkout", [`r-${i}`, "1/1"]));
    const list = objectsFromTablePage(page({ rows: many }), expect_);
    expect(list?.entries).toHaveLength(GOTO_PAGE_LIMIT);
    expect(list?.truncated).toBe(true);
  });
});

describe("objectsFromPods (watch cache — no request)", () => {
  const pod = (name: string, namespace: string, status: string): PodRow => ({
    name,
    namespace,
    ready: "1/1",
    status,
    restarts: 0,
    ageSecs: 1,
    ip: null,
    node: null,
  });
  const rows = [pod("a", "checkout", "Running"), pod("b", "web", "CrashLoopBackOff")];

  it("filters by namespace and keeps the status", () => {
    expect(objectsFromPods(rows, "web")).toEqual({
      entries: [{ gvr: "v1/pods", namespace: "web", name: "b", status: "CrashLoopBackOff" }],
      truncated: false,
    });
    expect(objectsFromPods(rows, "*").entries).toHaveLength(2);
    expect(objectsFromPods(rows, null).entries).toHaveLength(2);
  });

  it("is capped like a page", () => {
    const many = Array.from({ length: GOTO_PAGE_LIMIT + 1 }, (_, i) => pod(`p-${i}`, "checkout", "Running"));
    const list = objectsFromPods(many, "checkout");
    expect(list.entries).toHaveLength(GOTO_PAGE_LIMIT);
    expect(list.truncated).toBe(true);
  });
});
