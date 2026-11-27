/**
 * CS-50 acceptance — readable log timestamps (openspec/changes/cs-50-logs-ux
 * design.md §3). Pure function; RED until `./timestamp` exists.
 */
import { describe, expect, it } from "vitest";
import { formatLogTs } from "./timestamp";

describe("formatLogTs", () => {
  it("renders UTC HH:MM:SS.mmm and keeps the raw value as `full`", () => {
    expect(formatLogTs("2026-11-12T09:00:00Z")).toEqual({
      short: "09:00:00.000",
      full: "2026-11-12T09:00:00Z",
    });
  });

  it("truncates nanoseconds to milliseconds (never rounds up)", () => {
    expect(formatLogTs("2026-11-12T09:00:00.123456789Z").short).toBe("09:00:00.123");
    expect(formatLogTs("2026-11-12T09:00:00.999999999Z").short).toBe("09:00:00.999");
    expect(formatLogTs("2026-11-12T09:00:00.5Z").short).toBe("09:00:00.500");
  });

  it("converts a numeric offset to UTC", () => {
    expect(formatLogTs("2026-11-12T11:30:00+02:00").short).toBe("09:30:00.000");
    expect(formatLogTs("2026-11-12T00:15:00+01:00").short).toBe("23:15:00.000");
  });

  it("falls back to the raw text when it is not RFC 3339 (never throws, never blank)", () => {
    expect(formatLogTs("garbage")).toEqual({ short: "garbage", full: "garbage" });
    expect(formatLogTs("")).toEqual({ short: "", full: "" });
  });
});
