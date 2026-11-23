/** CS-37 37-3a acceptance: source copy + bottom-bar item. RED until 37-3a. */
import { describe, expect, it } from "vitest";
import { safeStatusItem, sourceText } from "./sourceText";

describe("sourceText", () => {
  it("names the token and which name carried it", () => {
    expect(sourceText({ safe: true, source: { kind: "auto", matched: { source: "context", token: "prod" } } })).toBe(
      "auto: context name token 'prod'",
    );
    expect(sourceText({ safe: true, source: { kind: "auto", matched: { source: "cluster", token: "prd" } } })).toBe(
      "auto: cluster name token 'prd'",
    );
  });
  it("manual on / off / not flagged", () => {
    expect(sourceText({ safe: true, source: { kind: "manualOn" } })).toBe("manual on");
    expect(sourceText({ safe: false, source: { kind: "manualOff", wouldMatch: null } })).toBe("manual off");
    expect(
      sourceText({ safe: false, source: { kind: "manualOff", wouldMatch: { source: "context", token: "prd" } } }),
    ).toBe("manual off (name has 'prd')");
    expect(sourceText({ safe: false, source: { kind: "notFlagged" } })).toBe("not flagged");
  });
  it("invalid config reads as safe with a fix hint, never raw data", () => {
    const t = sourceText({ safe: true, source: { kind: "configInvalid" } });
    expect(t).toMatch(/settings\.json/);
    expect(t).not.toMatch(/\[object|undefined/);
  });
});

describe("safeStatusItem", () => {
  it("hidden when not safe", () => {
    expect(safeStatusItem({ safe: false, source: { kind: "notFlagged" } })).toBeNull();
    expect(safeStatusItem({ safe: false, source: { kind: "manualOff", wouldMatch: null } })).toBeNull();
  });
  it("auto tag only for name detection", () => {
    const auto = safeStatusItem({ safe: true, source: { kind: "auto", matched: { source: "context", token: "prod" } } });
    expect(auto).toEqual({
      label: "Safe cluster · read-only",
      autoTag: true,
      ariaLabel: "Safe cluster, read-only, detected from the name. Open Settings, Clusters.",
    });
    const manual = safeStatusItem({ safe: true, source: { kind: "manualOn" } });
    expect(manual).toEqual({
      label: "Safe cluster · read-only",
      autoTag: false,
      ariaLabel: "Safe cluster, read-only. Open Settings, Clusters.",
    });
  });
});
