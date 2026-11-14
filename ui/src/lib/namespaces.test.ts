/**
 * CS-06b-2c-2 acceptance tests — namespace picker helpers (UXR-12 GUI half,
 * UXR-3 manual entry; openspec/changes/cs-06b-2c-2-autocomplete-views/
 * design.md §Namespace picker). Cache-only source list, DNS-1123 manual
 * entry, bounded selection, `-n a,b` AST.
 */
import { describe, expect, it } from "vitest";
import { EMPTY_FILTER, MAX_NAMESPACE_SUBSET, isValidNamespace, parseFilter } from "./filter/parse";
import {
  MAX_NAMESPACE_SOURCES,
  MAX_PICKER_SELECTION,
  NAMESPACE_EMPTY_MESSAGE,
  NAMESPACE_INVALID_MESSAGE,
  collectNamespaces,
  parseManualNamespace,
  toggleNamespace,
  withNamespaceScope,
} from "./namespaces";

const rows = (...names: Array<string | null>) => names.map((namespace) => ({ namespace }));

describe("constants and the shared -n rule", () => {
  it("caps: 200 sources, 6 selected (= the -n cap of 2a); isValidNamespace is the parser's rule (guard)", () => {
    expect(MAX_NAMESPACE_SOURCES).toBe(200);
    expect(MAX_PICKER_SELECTION).toBe(MAX_NAMESPACE_SUBSET);
    expect(MAX_PICKER_SELECTION).toBe(6);
    expect(isValidNamespace("web")).toBe(true);
    expect(isValidNamespace("Web")).toBe(false);
    expect(isValidNamespace("a".repeat(64))).toBe(false);
  });
});

describe("collectNamespaces", () => {
  it("unions cached rows and pins: unique, valid only, sorted", () => {
    expect(collectNamespaces(rows("web", "checkout", null, "web", "Bad_NS", "*", "payments"), ["kube-system", "*", "web", "x y"])).toEqual([
      "checkout",
      "kube-system",
      "payments",
      "web",
    ]);
  });

  it("drops names longer than 63 characters and control characters", () => {
    expect(collectNamespaces(rows("a".repeat(64), "ok\u001b", "fine"), [])).toEqual(["fine"]);
  });

  it("is empty for no input and never mutates its inputs", () => {
    expect(collectNamespaces([], [])).toEqual([]);
    const r = rows("b", "a");
    const p = ["d", "c"];
    collectNamespaces(r, p);
    expect(r.map((x) => x.namespace)).toEqual(["b", "a"]);
    expect(p).toEqual(["d", "c"]);
  });

  it("caps at 200 names and pins win the cap", () => {
    const many = rows(...Array.from({ length: 250 }, (_, i) => `ns-${String(i).padStart(3, "0")}`));
    const out = collectNamespaces(many, ["zzz-pin"]);
    expect(out).toHaveLength(MAX_NAMESPACE_SOURCES);
    expect(out).toContain("zzz-pin");
    expect(out).toEqual([...out].sort());
    expect(collectNamespaces(many, [])).toHaveLength(MAX_NAMESPACE_SOURCES);
  });
});

describe("parseManualNamespace", () => {
  it("accepts DNS-1123 labels, trimming surrounding whitespace", () => {
    expect(parseManualNamespace(" payments ")).toEqual({ ok: true, namespace: "payments" });
    expect(parseManualNamespace("a")).toEqual({ ok: true, namespace: "a" });
    expect(parseManualNamespace("0-9")).toEqual({ ok: true, namespace: "0-9" });
    expect(parseManualNamespace("a".repeat(63))).toEqual({ ok: true, namespace: "a".repeat(63) });
  });

  it("blank → the empty message; anything else invalid → the fixed invalid message (never echoed)", () => {
    expect(parseManualNamespace("")).toEqual({ ok: false, message: NAMESPACE_EMPTY_MESSAGE });
    expect(parseManualNamespace("   ")).toEqual({ ok: false, message: NAMESPACE_EMPTY_MESSAGE });
    for (const bad of ["Payments", "pay_ments", "-a", "a-", "a b", "a,b", "*", "a".repeat(64), "a\u0007", "a‮b", "x".repeat(100_000)]) {
      const r = parseManualNamespace(bad);
      expect(r, JSON.stringify(bad.slice(0, 12))).toEqual({ ok: false, message: NAMESPACE_INVALID_MESSAGE });
    }
  });
});

describe("toggleNamespace", () => {
  it("adds at the end and removes; never mutates", () => {
    const base = ["a"] as const;
    expect(toggleNamespace(base, "b")).toEqual(["a", "b"]);
    expect(toggleNamespace(["a", "b"], "a")).toEqual(["b"]);
    expect(base).toEqual(["a"]);
  });

  it("refuses a 7th name and an invalid name with the SAME reference; removing at the cap works", () => {
    const six = ["a", "b", "c", "d", "e", "f"];
    expect(toggleNamespace(six, "g")).toBe(six);
    expect(toggleNamespace(six, "Bad_NS")).toBe(six);
    expect(toggleNamespace(six, "f")).toEqual(["a", "b", "c", "d", "e"]);
  });
});

describe("withNamespaceScope", () => {
  it("2..6 distinct valid names → scope `namespaces` in the given order, everything else kept", () => {
    const parsed = parseFilter("-l app=web nginx");
    if (!parsed.ok) throw new Error("fixture must parse");
    const next = withNamespaceScope(parsed.ast, ["web", "checkout"]);
    expect(next).not.toBeNull();
    expect(next?.scope).toEqual({ kind: "namespaces", namespaces: ["web", "checkout"] });
    expect(next?.labelSelector).toBe("app=web");
    expect(next?.terms).toEqual(parsed.ast.terms);
    expect(parsed.ast.scope).toBeNull();
  });

  it("replaces an existing -n/-A scope", () => {
    const parsed = parseFilter("-A");
    if (!parsed.ok) throw new Error("fixture must parse");
    expect(withNamespaceScope(parsed.ast, ["a", "b"])?.scope).toEqual({ kind: "namespaces", namespaces: ["a", "b"] });
  });

  it("anything else → null: fewer than 2, more than 6, duplicates, invalid names", () => {
    expect(withNamespaceScope(EMPTY_FILTER, [])).toBeNull();
    expect(withNamespaceScope(EMPTY_FILTER, ["a"])).toBeNull();
    expect(withNamespaceScope(EMPTY_FILTER, ["a", "b", "c", "d", "e", "f", "g"])).toBeNull();
    expect(withNamespaceScope(EMPTY_FILTER, ["a", "a"])).toBeNull();
    expect(withNamespaceScope(EMPTY_FILTER, ["a", "Bad_NS"])).toBeNull();
    expect(withNamespaceScope(EMPTY_FILTER, ["a", "b,c"])).toBeNull();
  });
});
