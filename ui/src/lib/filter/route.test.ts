/**
 * CS-06b-1 acceptance tests — route codec `?ns=&l=&fs=&sort=&o=&q=`
 * (openspec/changes/cs-06b-1-filter-kubectl/design.md §Route codec).
 */
import { describe, expect, it } from "vitest";
import { EMPTY_FILTER, parseFilter, type FilterAst } from "./parse";
import { MAX_ROUTE_QUERY_LENGTH, ROUTE_PARAMS, routeToFilter, toRouteQuery } from "./route";

function ok(input: string): FilterAst {
  const r = parseFilter(input);
  if (!r.ok) throw new Error(`expected ok for ${JSON.stringify(input)}, got ${r.error.message}`);
  return r.ast;
}

function decodeErr(query: string): string {
  const r = routeToFilter(query);
  if (r.ok) throw new Error(`expected decode error for ${JSON.stringify(query)}`);
  return r.message;
}

describe("toRouteQuery", () => {
  it("empty filter encodes to an empty query; param order is fixed", () => {
    // CS-06b-2b supersede: `L` + `sl` (label display flags) before `q`.
    expect(ROUTE_PARAMS).toEqual(["ns", "l", "fs", "sort", "o", "L", "sl", "q"]);
    expect(toRouteQuery(EMPTY_FILTER)).toBe("");
  });

  it("encodes server parts, sort and output with URLSearchParams", () => {
    const a: FilterAst = {
      ...EMPTY_FILTER,
      scope: { kind: "namespace", namespace: "web" },
      labelSelector: "app=web",
      fieldSelector: "status.phase=Running",
      sort: { path: ".metadata.name", column: "name" },
      output: "wide",
    };
    expect(toRouteQuery(a)).toBe(
      "ns=web&l=app%3Dweb&fs=status.phase%3DRunning&sort=.metadata.name&o=wide",
    );
    expect(toRouteQuery({ ...EMPTY_FILTER, scope: { kind: "all" } })).toBe("ns=*");
  });

  it("local terms go to q as filter text; ignored flags are never encoded", () => {
    const a: FilterAst = {
      ...EMPTY_FILTER,
      terms: [
        { kind: "text", value: "node eu", negate: false },
        { kind: "column", column: "restarts", op: ">", value: "3", negate: false },
      ],
      ignored: ["--token", "-w"],
    };
    const q = toRouteQuery(a);
    expect(new URLSearchParams(q).get("q")).toBe("'node eu' restarts>3");
    expect(q).not.toContain("token");
  });
});

describe("routeToFilter", () => {
  it("round-trips every non-paste filter", () => {
    for (const input of [
      "-n web",
      "-A",
      "-l app=web,tier!=db",
      "-l env in (prod, stg) --field-selector status.phase!=Running",
      "--sort-by=.metadata.creationTimestamp -o wide",
      "nginx !/^old-/ restarts>3 !status:Running 'node eu' ns:web",
      "-n web -l app=api --sort-by=.status.containerStatuses[0].restartCount ready!=n/n age<10m",
    ]) {
      const a = ok(input);
      const r = routeToFilter(toRouteQuery(a));
      if (!r.ok) throw new Error(`round trip failed for ${input}: ${r.message}`);
      expect(r.ast).toEqual(a);
      expect(parseFilter(r.text)).toEqual({ ok: true, ast: a });
    }
  });

  it("accepts a leading '?', ignores unknown params, '' is the empty filter", () => {
    const r = routeToFilter("?foo=1&ns=web");
    expect(r.ok && r.ast.scope).toEqual({ kind: "namespace", namespace: "web" });
    const empty = routeToFilter("");
    expect(empty.ok && empty.ast).toEqual(EMPTY_FILTER);
  });

  it("rejects duplicates, oversize, smuggled flags in q and invalid values", () => {
    expect(decodeErr("ns=a&ns=b")).toContain("ns");
    expect(MAX_ROUTE_QUERY_LENGTH).toBe(8192);
    expect(decodeErr(`q=${"a".repeat(MAX_ROUTE_QUERY_LENGTH)}`)).toContain("8192");
    expect(decodeErr("q=-l+app%3Dweb")).toContain("q");
    expect(decodeErr("q=--sort-by%3D.metadata.name")).toContain("q");
    expect(decodeErr("ns=Bad_NS").toLowerCase()).toContain("namespace");
    expect(decodeErr("sort=.status.phase")).toContain("--sort-by");
    expect(decodeErr("o=yaml")).toContain("wide");
  });
});
