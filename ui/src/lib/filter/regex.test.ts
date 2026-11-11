/**
 * CS-06 acceptance tests — safe regex for the `/` filter
 * (openspec/changes/cs-06-live-table/design.md §Filter grammar, §Threat model).
 */
import { describe, expect, it } from "vitest";
import { MAX_REGEX_LENGTH, compileSafeRegex } from "./regex";

describe("compileSafeRegex", () => {
  it("compiles ordinary patterns case-insensitively", () => {
    const r = compileSafeRegex("^api-.*-v2");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.re.test("API-checkout-v2")).toBe(true);
      expect(r.re.flags).toContain("i");
      expect(r.re.global).toBe(false);
      expect(r.re.sticky).toBe(false);
    }
    expect(compileSafeRegex("nginx|redis").ok).toBe(true);
    expect(compileSafeRegex("Crash.*Off").ok).toBe(true);
  });

  it.each(["(a+)+$", "(a*)*", "(\\w+\\s?)+$", "(a|aa)+", "(x|y)*z", "([a-z]+){2,}"])(
    "rejects catastrophic-backtracking shape %s",
    (src) => {
      const r = compileSafeRegex(src);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(0);
    },
  );

  it("rejects backreferences", () => {
    expect(compileSafeRegex("(a)\\1").ok).toBe(false);
  });

  it("enforces the length cap", () => {
    expect(MAX_REGEX_LENGTH).toBe(256);
    expect(compileSafeRegex("a".repeat(MAX_REGEX_LENGTH)).ok).toBe(true);
    const r = compileSafeRegex("a".repeat(MAX_REGEX_LENGTH + 1));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).toContain(String(MAX_REGEX_LENGTH));
  });

  it("reports syntax errors instead of throwing", () => {
    expect(() => compileSafeRegex("[abc")).not.toThrow();
    const r = compileSafeRegex("[abc");
    expect(r.ok).toBe(false);
  });
});
