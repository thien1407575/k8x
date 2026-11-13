/**
 * CS-06b-2a acceptance tests — filter grammar: namespace subset `-n a,b,c`
 * (UXR-12), label columns `-L` / `--label-columns`, `--show-labels`
 * (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Grammar).
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTER,
  MAX_LABEL_COLUMNS,
  MAX_NAMESPACE_SUBSET,
  filterChips,
  hasServerPart,
  needsLabels,
  parseFilter,
  type FilterAst,
} from "./parse";

function ok(input: string): FilterAst {
  const r = parseFilter(input);
  if (!r.ok) throw new Error(`expected ok for ${JSON.stringify(input)}, got ${r.error.message}`);
  return r.ast;
}

function err(input: string) {
  const r = parseFilter(input);
  if (r.ok) throw new Error(`expected error for ${JSON.stringify(input)}`);
  return r.error;
}

const chips = (a: FilterAst) => filterChips(a).map((c) => [c.label, c.source]);

describe("namespace subset (-n a,b,c)", () => {
  it("a comma list becomes a `namespaces` scope in input order, de-duplicated", () => {
    expect(MAX_NAMESPACE_SUBSET).toBe(6);
    expect(ok("-n web,api,web,jobs")).toEqual({
      ...EMPTY_FILTER,
      scope: { kind: "namespaces", namespaces: ["web", "api", "jobs"] },
    });
    expect(ok("--namespace=web,api").scope).toEqual({ kind: "namespaces", namespaces: ["web", "api"] });
  });

  it("a list that de-duplicates to one namespace is a plain namespace scope", () => {
    expect(ok("-n web,web").scope).toEqual({ kind: "namespace", namespace: "web" });
    // CS-06 single-namespace ASTs are unchanged.
    expect(ok("-n web")).toEqual({ ...EMPTY_FILTER, scope: { kind: "namespace", namespace: "web" } });
  });

  it("is a server part with one `-n a,b` chip", () => {
    const a = ok("-n web,api nginx");
    expect(hasServerPart(a)).toBe(true);
    expect(chips(a)).toEqual([
      ["-n web,api", "server"],
      ["nginx", "local"],
    ]);
  });

  it("rejects more than MAX_NAMESPACE_SUBSET distinct namespaces", () => {
    const six = "a,b,c,d,e,f";
    expect(ok(`-n ${six}`).scope).toEqual({ kind: "namespaces", namespaces: six.split(",") });
    expect(err(`-n ${six},g`).message).toContain(String(MAX_NAMESPACE_SUBSET));
    // duplicates do not count against the cap
    expect(ok(`-n ${six},a,b`).scope).toEqual({ kind: "namespaces", namespaces: six.split(",") });
  });

  it("rejects an invalid or empty element, naming it — never `-A` as a fallback", () => {
    const bad = err("-n web,Bad_NS");
    expect(bad.message).toContain("Bad_NS");
    expect(bad.message.toLowerCase()).toContain("namespace");
    expect(err("-n web,,api").message.toLowerCase()).toContain("empty");
    expect(err("-n web,").message.toLowerCase()).toContain("empty");
  });

  it("still conflicts with a second -n and with -A", () => {
    expect(err("-n a,b -n c").message.length).toBeGreaterThan(0);
    expect(err("-n a,b -A").message.toLowerCase()).toMatch(/-a|all/);
    expect(err("-A -n a,b").message.toLowerCase()).toMatch(/-a|all/);
  });

  it("works in paste mode (scope only; the view never leaves the activity's context)", () => {
    const a = ok("kubectl get pods -n web,api --context prod");
    expect(a.scope).toEqual({ kind: "namespaces", namespaces: ["web", "api"] });
    expect(a.ignored).toEqual(["--context"]);
  });
});

describe("label columns (-L) and --show-labels", () => {
  it("-L keys are de-duplicated, merged across repeats, in input order", () => {
    expect(MAX_LABEL_COLUMNS).toBe(10);
    expect(ok("-L app,tier -L app --label-columns=example.com/team")).toEqual({
      ...EMPTY_FILTER,
      labelColumns: ["app", "tier", "example.com/team"],
    });
  });

  it("--show-labels sets showLabels; both are absent by default", () => {
    expect(ok("--show-labels")).toEqual({ ...EMPTY_FILTER, showLabels: true });
    expect(ok("--show-labels --show-labels").showLabels).toBe(true);
    const plain = ok("nginx -l app=web");
    expect("labelColumns" in plain).toBe(false);
    expect("showLabels" in plain).toBe(false);
  });

  it("needsLabels is true exactly when -L or --show-labels is present", () => {
    expect(needsLabels(ok("-L app"))).toBe(true);
    expect(needsLabels(ok("--show-labels"))).toBe(true);
    expect(needsLabels(ok("-n a,b -l app=web restarts>3 --sort-by=.metadata.name -o wide"))).toBe(false);
    expect(needsLabels(EMPTY_FILTER)).toBe(false);
  });

  it("label chips are local, after sort/output, -L before --show-labels", () => {
    expect(chips(ok("--show-labels -L app,tier -l x=y --sort-by=.metadata.name -o wide"))).toEqual([
      ["-l x=y", "server"],
      ["--sort-by=.metadata.name", "local"],
      ["-o wide", "local"],
      ["-L app,tier", "local"],
      ["--show-labels", "local"],
    ]);
    // label columns never change the server part
    expect(hasServerPart(ok("-L app --show-labels"))).toBe(false);
  });

  it("rejects a missing value, an invalid key and more than MAX_LABEL_COLUMNS keys", () => {
    expect(err("-L").message).toContain("-L");
    const bad = err("-L 'bad key!'");
    expect(bad.message).toContain("-L");
    expect(err("-L app,,tier").message.toLowerCase()).toContain("empty");
    const eleven = Array.from({ length: 11 }, (_, i) => `k${i}`).join(",");
    expect(err(`-L ${eleven}`).message).toContain(String(MAX_LABEL_COLUMNS));
  });

  it("a pasted kubectl command now honours -L / --show-labels (no longer ignored)", () => {
    const a = ok("kubectl get pods -A -L app --show-labels -w");
    expect(a.labelColumns).toEqual(["app"]);
    expect(a.showLabels).toBe(true);
    expect(a.ignored).toEqual(["-w"]);
  });
});
