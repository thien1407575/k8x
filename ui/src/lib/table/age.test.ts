/** CS-35 S2 acceptance: unified age format (ui-ux section 5). RED until 35-2. */
import { describe, expect, it } from "vitest";
import { formatAgeFromIso, formatAgeShort } from "./age";

describe("formatAgeShort", () => {
  it.each([
    [0, "0s"],
    [42, "42s"],
    [59, "59s"],
    [60, "1m"],
    [840, "14m"],
    [3_600, "1h"],
    [5_400, "1h30m"],
    [15_120, "4h12m"],
    [14_400, "4h"],
    [86_400, "1d"],
    [90_000, "1d1h"],
    [3 * 86_400 + 4 * 3_600 + 59, "3d4h"],
    [365 * 86_400, "1y"],
    [2 * 365 * 86_400 + 40 * 86_400, "2y40d"],
    [-5, "0s"],
  ])("%d -> %s", (secs, text) => {
    expect(formatAgeShort(secs)).toBe(text);
  });
  it("null, undefined and NaN are an em dash", () => {
    expect(formatAgeShort(null)).toBe("—");
    expect(formatAgeShort(undefined)).toBe("—");
    expect(formatAgeShort(Number.NaN)).toBe("—");
  });
  it("never shows more than two units", () => {
    for (const s of [90_061, 31_536_000 + 86_400 + 3_600, 123_456_789]) {
      expect(formatAgeShort(s).match(/\d+[smhdy]/g)?.length ?? 0).toBeLessThanOrEqual(2);
    }
  });
});

describe("formatAgeFromIso", () => {
  const NOW = Date.parse("2026-11-23T12:00:00Z");
  it("formats the difference to now", () => {
    expect(formatAgeFromIso("2026-11-23T11:59:18Z", NOW)).toBe("42s");
    expect(formatAgeFromIso("2026-11-20T08:00:00Z", NOW)).toBe("3d4h");
  });
  it("null and garbage are an em dash", () => {
    expect(formatAgeFromIso(null, NOW)).toBe("—");
    expect(formatAgeFromIso("not a date", NOW)).toBe("—");
  });
  it("a future timestamp is 0s", () => {
    expect(formatAgeFromIso("2026-11-23T12:00:05Z", NOW)).toBe("0s");
  });
});
