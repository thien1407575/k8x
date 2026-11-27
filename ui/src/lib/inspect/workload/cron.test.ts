/**
 * CS-47 [red] — CronJob next run (design.md §4). Fails today: the stub throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import { nextRunOf } from "./cron";

const at = (iso: string) => ({ kind: "at", at: new Date(iso) });
const from = new Date("2026-11-26T12:03:20Z"); // a Thursday

describe("nextRunOf", () => {
  it("*/5 * * * * -> the next 5-minute mark", () => expect(nextRunOf("*/5 * * * *", from)).toEqual(at("2026-11-26T12:05:00Z")));

  it("is strictly after `from`: exactly on a match returns the following one", () => {
    expect(nextRunOf("*/5 * * * *", new Date("2026-11-26T12:05:00Z"))).toEqual(at("2026-11-26T12:10:00Z"));
  });

  it("0 0 * * * -> next midnight UTC; @daily and @midnight are the same", () => {
    expect(nextRunOf("0 0 * * *", from)).toEqual(at("2026-11-27T00:00:00Z"));
    expect(nextRunOf("@daily", from)).toEqual(at("2026-11-27T00:00:00Z"));
    expect(nextRunOf("@midnight", from)).toEqual(at("2026-11-27T00:00:00Z"));
  });

  it("@hourly / @weekly / @monthly / @yearly", () => {
    expect(nextRunOf("@hourly", from)).toEqual(at("2026-11-26T13:00:00Z"));
    expect(nextRunOf("@weekly", from)).toEqual(at("2026-11-29T00:00:00Z")); // Sunday
    expect(nextRunOf("@monthly", from)).toEqual(at("2026-12-01T00:00:00Z"));
    expect(nextRunOf("@yearly", from)).toEqual(at("2027-01-01T00:00:00Z"));
    expect(nextRunOf("@annually", from)).toEqual(at("2027-01-01T00:00:00Z"));
  });

  it("lists, ranges and steps: 15,45 9-10 * * 1-5/2 (Mon, Wed, Fri)", () => {
    // Thursday 12:03 -> next is Friday 09:15
    expect(nextRunOf("15,45 9-10 * * 1-5/2", from)).toEqual(at("2026-11-27T09:15:00Z"));
  });

  it("names: 0 6 * JAN MON -> first Monday-in-January 06:00", () => {
    expect(nextRunOf("0 6 * JAN MON", from)).toEqual(at("2027-01-04T06:00:00Z"));
  });

  it("day-of-month and day-of-week both restricted: either matches (Vixie)", () => {
    // 13th OR Friday: Friday 2026-11-27 comes before Dec 13
    expect(nextRunOf("0 0 13 * 5", from)).toEqual(at("2026-11-27T00:00:00Z"));
  });

  it("Feb 29 is found across years (horizon 8y)", () => expect(nextRunOf("30 2 29 2 *", from)).toEqual(at("2028-02-29T02:30:00Z")));

  it("day-of-week 7 means Sunday", () => expect(nextRunOf("0 0 * * 7", from)).toEqual(at("2026-11-29T00:00:00Z")));

  it("invalid expressions are reported, never thrown", () => {
    for (const bad of ["", "* * * *", "61 * * * *", "* 24 * * *", "* * 0 * *", "a b c d e", "*/0 * * * *", "@every 5m"]) {
      expect(nextRunOf(bad, from)).toEqual({ kind: "invalid" });
    }
  });

  it("timeZone: absent / UTC / Etc/UTC compute; any other zone is `unsupported` (never guessed)", () => {
    expect(nextRunOf("0 0 * * *", from, "UTC").kind).toBe("at");
    expect(nextRunOf("0 0 * * *", from, "Etc/UTC").kind).toBe("at");
    expect(nextRunOf("0 0 * * *", from, null).kind).toBe("at");
    const r = nextRunOf("0 0 * * *", from, "Europe/Paris");
    expect(r.kind).toBe("unsupported");
    expect(JSON.stringify(r)).toContain("Europe/Paris");
  });
});
