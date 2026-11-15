/**
 * CS-06b-2c-2 acceptance tests — `parseFilter` rejects control and bidi
 * characters (cs-06b-2c-1 security review LOW-1; openspec/changes/
 * cs-06b-2c-2-autocomplete-views/design.md §LOW-1). Same predicate and the
 * same predicate as the route codec; the messages differ since cs-p1-hardening C3
 * ("filter contains …" vs "route contains …"). The offending value is never echoed.
 * Control characters are written as string escapes (eslint `no-control-regex`).
 */
import { describe, expect, it } from "vitest";
import { CONTROL_CHARS_MESSAGE, MAX_FILTER_INPUT_LENGTH, hasControlOrBidi, parseFilter } from "./parse";
import { ROUTE_CONTROL_CHARS_MESSAGE, routeToFilter, toRouteQuery } from "./route";

describe("hasControlOrBidi", () => {
  it("is true for C0, DEL, C1 and the bidi embedding/override/isolate ranges", () => {
    for (const c of [
      "\u0000", "\u0009", "\u000a", "\u000d", "\u001b", "\u001f",
      "\u007f", "\u0085", "\u009b", "\u009f",
      "‪", "‭", "‮", "⁦", "⁩",
    ]) {
      expect(hasControlOrBidi(`a${c}b`), JSON.stringify(c)).toBe(true);
    }
  });

  it("is false for ordinary text and the code units just outside the ranges (guard)", () => {
    for (const v of ["", "abc", "café", "日本語", "a b", " ", " ", " ", "⁥", "⁪"]) {
      expect(hasControlOrBidi(v), JSON.stringify(v)).toBe(false);
    }
  });
});

describe("parseFilter — control / bidi characters (LOW-1)", () => {
  // cs-p1-hardening C3 (planner amendment of ruling D-1, `integrity-ack`): a
  // TYPED filter must not say "route" — the user never typed a route. The
  // route codec keeps its own text; the two constants are no longer aliases.
  it("typed filters say `filter`, the route codec keeps `route` (C3)", () => {
    expect(CONTROL_CHARS_MESSAGE).toBe("filter contains control or bidirectional characters");
    expect(ROUTE_CONTROL_CHARS_MESSAGE).toBe("route contains control or bidirectional characters");
    expect(ROUTE_CONTROL_CHARS_MESSAGE).not.toBe(CONTROL_CHARS_MESSAGE);
  });

  it("rejects them in free text, selectors, scope, quotes and flags with the fixed message", () => {
    for (const input of [
      "a\u0007b",
      "-l app=a\u001bb",
      "-n a\u0000b",
      "'quoted \u007f text'",
      "x‮y",
      "-A ⁦",
      "nginx\u009bz",
      "--field-selector metadata.name=a\u0085",
      "a\tb",
      "a\nb",
      "a\r\nb",
    ]) {
      const r = parseFilter(input);
      expect(r.ok, JSON.stringify(input)).toBe(false);
      if (!r.ok) expect(r.error.message, JSON.stringify(input)).toBe(CONTROL_CHARS_MESSAGE);
    }
  });

  it("points at the first offending code unit and never echoes it", () => {
    const r = parseFilter("ab\u0007cd\u001b");
    expect(r).toMatchObject({ ok: false, error: { message: CONTROL_CHARS_MESSAGE, start: 2, end: 3 } });
    const secret = parseFilter("SECRET‮txt");
    expect(secret.ok).toBe(false);
    if (!secret.ok) {
      expect(secret.error.message).not.toContain("SECRET");
      expect(secret.error.start).toBe(6);
    }
  });

  it("also rejects them inside a pasted kubectl command", () => {
    for (const input of ["kubectl get pods -l app=a\u0007b", "kubectl get pods -n web\n-A", "k get pods x‮y"]) {
      const r = parseFilter(input);
      expect(r.ok, JSON.stringify(input)).toBe(false);
      if (!r.ok) expect(r.error.message).toBe(CONTROL_CHARS_MESSAGE);
    }
  });

  it("the length cap is still checked first (guard)", () => {
    const r = parseFilter(`${"a".repeat(MAX_FILTER_INPUT_LENGTH)}\u0007`);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain("too long");
  });

  it("ordinary unicode still parses (guard)", () => {
    expect(parseFilter("café 日本語").ok).toBe(true);
  });

  it("every accepted filter round-trips through the route codec (Deviation 5 closed)", () => {
    for (const input of ["", "nginx", "-n a,b -l app=web", "-A", "-n checkout -l app=web !crash"]) {
      const parsed = parseFilter(input);
      if (!parsed.ok) throw new Error(`expected ${JSON.stringify(input)} to parse`);
      const decoded = routeToFilter(toRouteQuery(parsed.ast));
      expect(decoded.ok, JSON.stringify(input)).toBe(true);
    }
  });
});
