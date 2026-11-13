/**
 * CS-06 acceptance tests — filter-bar parser
 * (openspec/changes/cs-06-live-table/design.md §Filter grammar).
 */
import { describe, expect, it } from "vitest";
import {
  EMPTY_FILTER,
  MAX_SELECTOR_LENGTH,
  filterChips,
  hasServerPart,
  parseFilter,
  type FilterAst,
  type ParseResult,
} from "./parse";

function ok(input: string): FilterAst {
  const r: ParseResult = parseFilter(input);
  if (!r.ok) throw new Error(`expected ok for ${JSON.stringify(input)}, got ${r.error.message}`);
  return r.ast;
}

function err(input: string) {
  const r = parseFilter(input);
  if (r.ok) throw new Error(`expected error for ${JSON.stringify(input)}`);
  return r.error;
}

describe("parseFilter — local terms", () => {
  it("empty / blank input is the empty filter", () => {
    expect(ok("")).toEqual(EMPTY_FILTER);
    expect(ok("   ")).toEqual(EMPTY_FILTER);
  });

  it("free text, negation and regex", () => {
    expect(ok("nginx").terms).toEqual([{ kind: "text", value: "nginx", negate: false }]);
    expect(ok("!nginx").terms).toEqual([{ kind: "text", value: "nginx", negate: true }]);
    expect(ok("/^api-.*-v2/").terms).toEqual([{ kind: "regex", source: "^api-.*-v2", negate: false }]);
    expect(ok("!/crash/").terms).toEqual([{ kind: "regex", source: "crash", negate: true }]);
  });

  it("multiple terms are kept in order (AND)", () => {
    expect(ok("api !worker").terms).toEqual([
      { kind: "text", value: "api", negate: false },
      { kind: "text", value: "worker", negate: true },
    ]);
  });

  it("quotes keep spaces inside one text term", () => {
    expect(ok('"node eu"').terms).toEqual([{ kind: "text", value: "node eu", negate: false }]);
  });

  it("local-only filters have no server part", () => {
    expect(hasServerPart(ok("nginx !/x/"))).toBe(false);
  });
});

describe("parseFilter — kubectl flags (server side)", () => {
  it("-l / --selector in both spellings", () => {
    expect(ok("-l app=web,tier!=db").labelSelector).toBe("app=web,tier!=db");
    expect(ok("-l=app=web").labelSelector).toBe("app=web");
    expect(ok("--selector app=web").labelSelector).toBe("app=web");
    expect(ok("--selector=app=web").labelSelector).toBe("app=web");
  });

  it("-l consumes tokens until parentheses balance", () => {
    expect(ok("-l env in (prod, stg) nginx")).toEqual({
      ...EMPTY_FILTER,
      labelSelector: "env in (prod, stg)",
      terms: [{ kind: "text", value: "nginx", negate: false }],
    });
    expect(ok("-l env notin (dev)").labelSelector).toBe("env notin (dev)");
  });

  it("! right after -l is label non-existence, not text negation", () => {
    const ast = ok("-l !canary");
    expect(ast.labelSelector).toBe("!canary");
    expect(ast.terms).toEqual([]);
  });

  it("repeated -l and --field-selector are AND-merged with commas", () => {
    const ast = ok("-l app=web -l tier=fe --field-selector status.phase!=Running --field-selector=spec.nodeName=n1");
    expect(ast.labelSelector).toBe("app=web,tier=fe");
    expect(ast.fieldSelector).toBe("status.phase!=Running,spec.nodeName=n1");
  });

  it("namespace scope: -n / --namespace / -A / --all-namespaces", () => {
    expect(ok("-n kube-system").scope).toEqual({ kind: "namespace", namespace: "kube-system" });
    expect(ok("--namespace=web").scope).toEqual({ kind: "namespace", namespace: "web" });
    expect(ok("-A").scope).toEqual({ kind: "all" });
    expect(ok("--all-namespaces").scope).toEqual({ kind: "all" });
    expect(hasServerPart(ok("-A"))).toBe(true);
    expect(hasServerPart(ok("-l app=web"))).toBe(true);
  });

  it("flags and terms mix in any order", () => {
    expect(ok("api -n web -l app=api !old")).toEqual({
      scope: { kind: "namespace", namespace: "web" },
      labelSelector: "app=api",
      fieldSelector: null,
      terms: [
        { kind: "text", value: "api", negate: false },
        { kind: "text", value: "old", negate: true },
      ],
    });
  });
});

describe("parseFilter — errors carry a position", () => {
  it("missing flag value", () => {
    const e = err("nginx -l");
    expect(e.start).toBe(6);
    expect(e.end).toBe(8);
    expect(e.message).toMatch(/-l/);
  });

  it("unbalanced parentheses in a label selector", () => {
    const e = err("-l env in (prod");
    expect(e.message.toLowerCase()).toContain("parenthes");
  });

  it("malformed label selector requirement", () => {
    expect(err("-l =web").message.length).toBeGreaterThan(0);
    expect(err("-l app=web,,x=y").message.length).toBeGreaterThan(0);
  });

  it("malformed field selector", () => {
    expect(err("--field-selector status.phase").message.length).toBeGreaterThan(0);
  });

  it("invalid namespace name", () => {
    const e = err("-n Bad_NS");
    expect(e.start).toBe(3);
    expect(e.message.toLowerCase()).toContain("namespace");
  });

  it("conflicting scope", () => {
    expect(err("-n web -A").message.toLowerCase()).toMatch(/-a|all/);
    expect(err("-n a -n b").message.length).toBeGreaterThan(0);
  });

  // Superseded by CS-06b-1 (design.md §Superseded tests): `--sort-by` is now
  // supported, so it is replaced by `--watch` in this list. Superseded again by
  // CS-06b-2a (design.md §Superseded tests): `-L` / `--show-labels` are now
  // supported → replaced by `--watch-only` / `--no-headers`.
  it("unsupported kubectl flags name the flag (CS-06b scope)", () => {
    for (const flag of ["--watch", "--watch-only", "-o", "--no-headers", "-w"]) {
      const e = err(`nginx ${flag}`);
      expect(e.start).toBe(6);
      expect(e.message).toContain(flag.split("=")[0]);
    }
  });

  it("unsafe regex is a parse error, not a throw", () => {
    const e = err("/(a+)+$/");
    expect(e.start).toBe(0);
    expect(e.end).toBe(8);
  });

  it("empty regex and bare ! are errors", () => {
    expect(err("//").message.length).toBeGreaterThan(0);
    expect(err("!").message.length).toBeGreaterThan(0);
  });

  it("selectors over the 4 KB cap are rejected client-side", () => {
    expect(MAX_SELECTOR_LENGTH).toBe(4096);
    const long = `-l a=${"x".repeat(MAX_SELECTOR_LENGTH)}`;
    expect(err(long).message).toContain("4096");
  });
});

describe("filterChips", () => {
  it("one chip per condition, marked server or local", () => {
    const chips = filterChips(ok("-n web -l app=api --field-selector status.phase!=Running api !/old/"));
    expect(chips.map((c) => [c.label, c.source])).toEqual([
      ["-n web", "server"],
      ["-l app=api", "server"],
      ["--field-selector status.phase!=Running", "server"],
      ["api", "local"],
      ["!/old/", "local"],
    ]);
    expect(new Set(chips.map((c) => c.key)).size).toBe(chips.length);
  });

  it("-A chip is server-side; empty filter has no chips", () => {
    expect(filterChips(ok("-A"))).toEqual([expect.objectContaining({ label: "-A", source: "server" })]);
    expect(filterChips(EMPTY_FILTER)).toEqual([]);
  });
});
