/**
 * CS-30 30-3 acceptance — k9s aliases (design.md §4, ui-ux.md §8 invariants).
 * Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { expandAlias, K9S_ALIASES } from "./aliases";

describe("K9S_ALIASES (invariant pins)", () => {
  it("pins the RBAC / secrets / deployments aliases", () => {
    expect(K9S_ALIASES.dp).toBe("deployments");
    expect(K9S_ALIASES.sec).toBe("secrets");
    expect(K9S_ALIASES.ro).toBe("roles");
    expect(K9S_ALIASES.rb).toBe("rolebindings");
    expect(K9S_ALIASES.cr).toBe("clusterroles");
    expect(K9S_ALIASES.crb).toBe("clusterrolebindings");
  });

  it("keys and values are lowercase letters only; values are plurals", () => {
    for (const [key, value] of Object.entries(K9S_ALIASES)) {
      expect(key, key).toMatch(/^[a-z]+$/);
      expect(value, key).toMatch(/^[a-z]+s$/);
    }
  });

  it("never shadows the jump grammar's reserved heads", () => {
    for (const head of ["ctx", "context", "contexts", "ns", "namespace", "namespaces"]) {
      expect(Object.prototype.hasOwnProperty.call(K9S_ALIASES, head), head).toBe(false);
    }
  });

  it("is idempotent: a canonical plural expands to itself", () => {
    for (const key of Object.keys(K9S_ALIASES)) {
      const once = expandAlias(key);
      expect(expandAlias(once), key).toBe(once);
    }
  });
});

describe("expandAlias", () => {
  it("maps an alias to its canonical plural", () => {
    expect(expandAlias("dp")).toBe("deployments");
    expect(expandAlias("sec")).toBe("secrets");
    expect(expandAlias("crb")).toBe("clusterrolebindings");
  });

  it("is case-insensitive", () => {
    expect(expandAlias("DP")).toBe("deployments");
    expect(expandAlias("Crb")).toBe("clusterrolebindings");
  });

  it("leaves unknown tokens and canonical names unchanged", () => {
    expect(expandAlias("foo")).toBe("foo");
    expect(expandAlias("deployments")).toBe("deployments");
    expect(expandAlias("apps/v1/deployments")).toBe("apps/v1/deployments");
    expect(expandAlias("")).toBe("");
  });

  it("is a plain own-key lookup (no prototype keys)", () => {
    for (const token of ["constructor", "__proto__", "tostring", "hasownproperty", "valueof"]) {
      expect(expandAlias(token), token).toBe(token);
    }
  });
});
