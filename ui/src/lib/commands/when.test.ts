/**
 * CS-16a acceptance — when-clause grammar (ui-shell §6.2;
 * openspec/changes/cs-16a-palette-registry/design.md §when.ts).
 */
import { describe, expect, it } from "vitest";
import { MAX_WHEN_DEPTH, MAX_WHEN_LEN, evalWhen, parseWhen, whenMatches } from "./when";

const ctx = {
  tableFocus: true,
  inputFocus: false,
  clusterEnv: "prod",
  activeActivityKind: "workloads",
  emptyString: "",
};

describe("parseWhen", () => {
  it("empty and whitespace-only clauses are always true", () => {
    expect(parseWhen("")).toEqual({ op: "true" });
    expect(parseWhen("   ")).toEqual({ op: "true" });
    expect(whenMatches("", {})).toBe(true);
  });

  it("parses keys, negation, equality and parentheses into the frozen AST", () => {
    expect(parseWhen("tableFocus")).toEqual({ op: "key", key: "tableFocus" });
    expect(parseWhen("!inputFocus")).toEqual({ op: "not", expr: { op: "key", key: "inputFocus" } });
    expect(parseWhen("clusterEnv == 'prod'")).toEqual({ op: "eq", key: "clusterEnv", value: "prod" });
    expect(parseWhen("aiEnabled == true")).toEqual({ op: "eq", key: "aiEnabled", value: true });
    expect(parseWhen("a == b")).toEqual({ op: "eq", key: "a", value: "b" });
    expect(parseWhen("(a)")).toEqual({ op: "key", key: "a" });
  });

  it("&& binds tighter than ||, ! tighter than &&", () => {
    expect(parseWhen("a || b && c")).toEqual({
      op: "or",
      left: { op: "key", key: "a" },
      right: { op: "and", left: { op: "key", key: "b" }, right: { op: "key", key: "c" } },
    });
    expect(parseWhen("!a && b")).toEqual({
      op: "and",
      left: { op: "not", expr: { op: "key", key: "a" } },
      right: { op: "key", key: "b" },
    });
  });

  it("returns null for syntax errors instead of throwing", () => {
    for (const bad of ["&&", "a &&", "(a", "a)", "a == ", "== 'x'", "a = 'x'", "a & b", "'x'", "a b", "a == 'x", "!", "a ||| b"]) {
      expect(parseWhen(bad), bad).toBeNull();
    }
  });

  it("rejects over-long sources and over-deep nesting", () => {
    expect(parseWhen("a".repeat(MAX_WHEN_LEN + 1))).toBeNull();
    expect(parseWhen("a".repeat(MAX_WHEN_LEN))).toEqual({ op: "key", key: "a".repeat(MAX_WHEN_LEN) });
    const deep = "(".repeat(MAX_WHEN_DEPTH + 1) + "a" + ")".repeat(MAX_WHEN_DEPTH + 1);
    expect(parseWhen(deep)).toBeNull();
    expect(parseWhen("!".repeat(MAX_WHEN_DEPTH + 1) + "a")).toBeNull();
    const ok = "(".repeat(4) + "a" + ")".repeat(4);
    expect(parseWhen(ok)).toEqual({ op: "key", key: "a" });
  });

  it("never evaluates code", () => {
    expect(parseWhen("constructor.constructor('alert(1)')()")).toBeNull();
  });
});

describe("evalWhen / whenMatches", () => {
  it("bare keys are truthy for true booleans and non-empty strings, false when missing", () => {
    expect(whenMatches("tableFocus", ctx)).toBe(true);
    expect(whenMatches("inputFocus", ctx)).toBe(false);
    expect(whenMatches("clusterEnv", ctx)).toBe(true);
    expect(whenMatches("emptyString", ctx)).toBe(false);
    expect(whenMatches("terminalFocus", ctx)).toBe(false);
    expect(whenMatches("!terminalFocus", ctx)).toBe(true);
  });

  it("== compares strictly with the literal", () => {
    expect(whenMatches("clusterEnv == 'prod'", ctx)).toBe(true);
    expect(whenMatches("clusterEnv == 'dev'", ctx)).toBe(false);
    expect(whenMatches("tableFocus == true", ctx)).toBe(true);
    expect(whenMatches("tableFocus == 'true'", ctx)).toBe(false);
    expect(whenMatches("missing == ''", ctx)).toBe(false);
    expect(whenMatches("activeActivityKind == workloads", ctx)).toBe(true);
  });

  it("combines with precedence and parentheses", () => {
    expect(whenMatches("inputFocus || tableFocus && clusterEnv == 'prod'", ctx)).toBe(true);
    expect(whenMatches("(inputFocus || tableFocus) && clusterEnv == 'dev'", ctx)).toBe(false);
    expect(whenMatches("!(isMac && inputFocus)", ctx)).toBe(true);
    expect(whenMatches("!(isMac && inputFocus)", { isMac: true, inputFocus: true })).toBe(false);
    expect(whenMatches("!inputFocus && !terminalFocus && !editorFocus", ctx)).toBe(true);
  });

  it("an unparsable clause is false", () => {
    expect(whenMatches("tableFocus &&", ctx)).toBe(false);
  });

  it("reads own keys only (no prototype lookups)", () => {
    expect(whenMatches("toString", {})).toBe(false);
    expect(whenMatches("constructor", {})).toBe(false);
    expect(whenMatches("hasOwnProperty", ctx)).toBe(false);
  });

  it("evalWhen works on a parsed AST", () => {
    const expr = parseWhen("a && !b");
    expect(expr).not.toBeNull();
    if (expr === null) return;
    expect(evalWhen(expr, { a: true, b: false })).toBe(true);
    expect(evalWhen(expr, { a: true, b: true })).toBe(false);
    expect(evalWhen({ op: "true" }, {})).toBe(true);
  });
});
