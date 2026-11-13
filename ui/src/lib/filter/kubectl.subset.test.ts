/**
 * CS-06b-2a acceptance tests — Copy as kubectl + route codec for a namespace
 * subset and label columns
 * (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Copy as kubectl,
 * §Route).
 */
import { describe, expect, it } from "vitest";
import { parseFilter, type FilterAst } from "./parse";
import { toKubectl } from "./kubectl";
import { routeToFilter, toRouteQuery } from "./route";

function ok(input: string): FilterAst {
  const r = parseFilter(input);
  if (!r.ok) throw new Error(`expected ok for ${JSON.stringify(input)}, got ${r.error.message}`);
  return r.ast;
}

const TARGET = { context: "kind-dev", namespace: "default" };

describe("toKubectl — subset and labels", () => {
  it("a namespace subset has no single kubectl form → refused, never -A", () => {
    const r = toKubectl(ok("-n web,api -l app=x"), TARGET);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.message.toLowerCase()).toContain("namespace");
    expect(r.message).not.toContain("-A");
  });

  it("-L keys and --show-labels are emitted after -o wide, quoted", () => {
    const r = toKubectl(ok("-n web -o wide --show-labels -L app,example.com/team"), TARGET);
    expect(r).toEqual({
      ok: true,
      command: "kubectl get pods --context kind-dev -n web -o wide -L app,example.com/team --show-labels",
      omitted: [],
    });
  });
});

describe("route codec — subset", () => {
  it("encodes a subset as ns=a,b and round-trips it", () => {
    const a = ok("-n web,api restarts>3");
    const q = toRouteQuery(a);
    expect(new URLSearchParams(q).get("ns")).toBe("web,api");
    const r = routeToFilter(q);
    if (!r.ok) throw new Error(r.message);
    expect(r.ast).toEqual(a);
  });

  it("an untrusted subset deep link goes through the same caps and checks", () => {
    const tooMany = routeToFilter("ns=a,b,c,d,e,f,g");
    expect(tooMany.ok).toBe(false);
    const bad = routeToFilter("ns=web,Bad_NS");
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.message.toLowerCase()).toContain("namespace");
  });
});
