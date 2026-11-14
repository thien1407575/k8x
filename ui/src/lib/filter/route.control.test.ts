/**
 * CS-06b-2c-1 acceptance tests — route codec rejects decoded control and
 * bidi characters (cs-06b-2b security review L2; openspec/changes/
 * cs-06b-2c-columns-autocomplete/design.md §Route hardening).
 *
 * Every case below decodes `ok` before the fix (the filter grammar accepts
 * them as local text terms / field selector values).
 */
import { describe, expect, it } from "vitest";
import { ROUTE_CONTROL_CHARS_MESSAGE, routeToFilter } from "./route";

function rejected(query: string) {
  const r = routeToFilter(query);
  expect(r, query).toEqual({ ok: false, message: ROUTE_CONTROL_CHARS_MESSAGE });
}

describe("routeToFilter — control / bidi characters (L2)", () => {
  it("rejects a bidi override or isolate in q with the fixed message (value never echoed)", () => {
    for (const q of ["q=foo%E2%80%AE", "q=%E2%80%AAx", "q=%E2%81%A6x", "q=x%E2%81%A9"]) rejected(q);
    const r = routeToFilter("q=SECRET%E2%80%AEtxt");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.message).not.toContain("SECRET");
  });

  it("rejects C0 controls in any known param, percent-encoded or raw", () => {
    for (const q of [
      "q=a%1Bb",
      "q=a%00b",
      "q=a%09b",
      "fs=metadata.name%3Da%07",
      "l=app%3Dweb&q=x%0Ay",
      "q=a\u0007b",
    ]) {
      rejected(q);
    }
  });

  it("rejects DEL and C1 controls", () => {
    for (const q of ["q=a%7Fb", "q=a%C2%85b", "q=a%C2%9Bb"]) rejected(q);
  });

  it("ordinary unicode and unknown params with controls still decode (guard)", () => {
    const r = routeToFilter("q=caf%C3%A9&zz=%1B");
    expect(r).toMatchObject({ ok: true, text: "café" });
  });
});
