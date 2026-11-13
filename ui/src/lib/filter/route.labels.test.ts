/**
 * CS-06b-2b acceptance tests — route params for `-L` / `--show-labels`,
 * descending sort, the `q` guard for label flags, and `canonicalFilter`
 * (openspec/changes/cs-06b-2b-columns-views/design.md §Route).
 */
import { describe, expect, it } from "vitest";
import { EMPTY_FILTER, parseFilter, type FilterAst } from "./parse";
import { ROUTE_PARAMS, canonicalFilter, routeToFilter, toRouteQuery } from "./route";

function ok(input: string): FilterAst {
  const r = parseFilter(input);
  if (!r.ok) throw new Error(`parse failed: ${r.error.message}`);
  return r.ast;
}

function decodeErr(query: string): string {
  const r = routeToFilter(query);
  if (r.ok) throw new Error(`expected a decode error for ${query}`);
  return r.message;
}

describe("route params — labels + descending sort", () => {
  it("param order puts L and sl after o, before q", () => {
    expect(ROUTE_PARAMS).toEqual(["ns", "l", "fs", "sort", "o", "L", "sl", "q"]);
  });

  it("-L encodes as L (keys joined by ','), --show-labels as sl=1, descending sort as sort=-<path>", () => {
    const q = toRouteQuery(ok("-n web -L app,tier --show-labels --sort-by=-.metadata.name -o wide nginx"));
    expect(q).toBe("ns=web&sort=-.metadata.name&o=wide&L=app%2Ctier&sl=1&q=nginx");
    expect(toRouteQuery(ok("--show-labels"))).toBe("sl=1");
    expect(toRouteQuery(ok("-L app.kubernetes.io/name"))).toBe("L=app.kubernetes.io%2Fname");
  });

  it("round-trips label columns, --show-labels and descending sorts", () => {
    for (const input of [
      "-L app",
      "-L app,tier -L team",
      "--show-labels",
      "-n a,b -L app --show-labels restarts>3",
      "--sort-by=-.metadata.creationTimestamp",
      "-A -l app=web --sort-by=-.status.containerStatuses[0].restartCount -o wide -L app 'node eu'",
    ]) {
      const a = ok(input);
      const r = routeToFilter(toRouteQuery(a));
      if (!r.ok) throw new Error(`round trip failed for ${input}: ${r.message}`);
      expect(r.ast).toEqual(a);
      expect(parseFilter(r.text)).toEqual({ ok: true, ast: a });
    }
  });

  it("sl accepts exactly '1'; L goes through the -L checks", () => {
    for (const bad of ["sl=0", "sl=true", "sl=", "sl=1%20"]) {
      expect(decodeErr(bad), bad).toContain("sl");
    }
    expect(decodeErr("sl=1&sl=1")).toContain("sl");
    expect(decodeErr("L=app&L=tier")).toContain("L");
    expect(decodeErr("L=bad%20key")).toContain("-L");
    expect(decodeErr("L=a,,b")).toContain("empty");
  });

  it("the q guard rejects label display flags smuggled into q", () => {
    for (const smuggled of ["q=-L+app", "q=--label-columns%3Dapp", "q=--show-labels", "q=nginx+--show-labels"]) {
      expect(decodeErr(smuggled), smuggled).toContain("q");
    }
  });
});

describe("canonicalFilter", () => {
  it("is routeToFilter(toRouteQuery(ast)) — canonical text, flags in grammar order", () => {
    const r = canonicalFilter(ok("nginx --sort-by=.metadata.name -L app -l app=web"));
    expect(r).toEqual({
      ok: true,
      text: "-l app=web --sort-by=.metadata.name -L app nginx",
      ast: ok("-l app=web --sort-by=.metadata.name -L app nginx"),
    });
    expect(canonicalFilter(EMPTY_FILTER)).toEqual({ ok: true, text: "", ast: EMPTY_FILTER });
  });

  it("drops pasted credential flags and their values (never the raw text)", () => {
    const pasted = ok("kubectl get pods -n web --token=SECRET-TOKEN-1 -w --sort-by=.metadata.name");
    const r = canonicalFilter(pasted);
    if (!r.ok) throw new Error(r.message);
    expect(r.text).toBe("-n web --sort-by=.metadata.name");
    expect(JSON.stringify(r)).not.toContain("SECRET-TOKEN-1");
    expect(JSON.stringify(r)).not.toContain("token");
  });
});
