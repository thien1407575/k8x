/**
 * CS-06 security-review hardening (MEDIUM-2) — ReDoS guard bypasses via
 * bounded repeats of risky groups and chains of unbounded quantifiers.
 */
import { describe, expect, it } from "vitest";
import { compileSafeRegex } from "./regex";

describe("compileSafeRegex — ReDoS hardening", () => {
  it.each([
    "(a|aa){20}!",
    "(\\w+){12}!",
    "(a+){10}!",
    "(a|b){2,5}x",
    "\\w*\\w*\\w*\\w*\\w*\\w*\\w*!",
    ".*a.*b.*c.*d",
    "a?".repeat(26) + "a".repeat(26),
    "(a|aa)".repeat(20) + "!",
  ])("rejects %s", (pattern) => {
    expect(compileSafeRegex(pattern).ok).toBe(false);
  });

  it.each(["^api-.*-v2", "a.*b", "(foo|bar)", "(foo|bar)?-x", "(ab){3}", "x{2,}y", "[a-z]+-\\d+", "colou?r", "(?:api|web)-v2?", "a|b|c|d"])(
    "still accepts %s",
    (pattern) => {
      expect(compileSafeRegex(pattern).ok).toBe(true);
    },
  );
});
