/**
 * CS-54 54-1 (implementer-owned) — pure unit tests of the demo clock rebase.
 * Every function takes the shift explicitly so no test depends on the real
 * clock; only `demoShiftMs` is checked against a faked `Date`.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEMO_ANCHOR } from "./demoShared";
import { demoShiftMs, rebaseDeep, rebaseIso, rebaseRow } from "./demoClock";

const DAY = 86_400_000;

afterEach(() => {
  vi.useRealTimers();
});

describe("demoShiftMs", () => {
  it("is now minus the anchor", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(DEMO_ANCHOR) + 14 * DAY);
    expect(demoShiftMs()).toBe(14 * DAY);
  });

  it("is zero at the anchor", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.parse(DEMO_ANCHOR));
    expect(demoShiftMs()).toBe(0);
  });
});

describe("rebaseIso", () => {
  it("shifts an ISO timestamp and keeps the no-millis style", () => {
    expect(rebaseIso("2026-11-12T10:00:00Z", DAY)).toBe("2026-11-13T10:00:00Z");
  });

  it("keeps millisecond precision when the input had it", () => {
    expect(rebaseIso("2026-11-12T10:00:00.250Z", 1000)).toBe("2026-11-12T10:00:01.250Z");
  });

  it("is the identity for a zero shift and for unparseable text", () => {
    expect(rebaseIso("2026-11-12T10:00:00Z", 0)).toBe("2026-11-12T10:00:00Z");
    expect(rebaseIso("not a date", DAY)).toBe("not a date");
  });

  it("shifts backwards for a negative shift", () => {
    expect(rebaseIso("2026-11-12T10:00:00Z", -DAY)).toBe("2026-11-11T10:00:00Z");
  });
});

describe("rebaseRow", () => {
  it("shifts createdAt only and does not mutate the input", () => {
    const input = { name: "a", createdAt: "2026-11-12T08:00:00Z", cells: ["a", "2h"] };
    const out = rebaseRow(input, DAY);
    expect(out.createdAt).toBe("2026-11-13T08:00:00Z");
    expect(out.cells).toEqual(["a", "2h"]);
    expect(input.createdAt).toBe("2026-11-12T08:00:00Z");
  });

  it("keeps a null createdAt", () => {
    expect(rebaseRow({ createdAt: null }, DAY).createdAt).toBeNull();
  });
});

describe("rebaseDeep", () => {
  const doc = {
    metadata: { name: "x", creationTimestamp: "2026-11-12T09:00:00Z", annotations: { note: "2026-11-12T09:00:00Z" } },
    status: {
      conditions: [{ type: "Ready", lastTransition: "2026-11-12T09:30:00Z" }],
      notAfter: "2026-12-12T10:00:00Z",
      count: 3,
    },
  };

  it("shifts time-holding keys at any depth, and nothing else", () => {
    const out = rebaseDeep(doc, DAY) as typeof doc;
    expect(out.metadata.creationTimestamp).toBe("2026-11-13T09:00:00Z");
    expect(out.status.conditions[0].lastTransition).toBe("2026-11-13T09:30:00Z");
    expect(out.status.notAfter).toBe("2026-12-13T10:00:00Z");
    expect(out.metadata.annotations.note).toBe("2026-11-12T09:00:00Z");
    expect(out.status.count).toBe(3);
  });

  it("does not mutate the input", () => {
    rebaseDeep(doc, DAY);
    expect(doc.metadata.creationTimestamp).toBe("2026-11-12T09:00:00Z");
  });

  it("accepts extra time keys", () => {
    const out = rebaseDeep({ firstSeen: "2026-11-12T10:00:00Z" }, DAY, ["firstSeen"]) as { firstSeen: string };
    expect(out.firstSeen).toBe("2026-11-13T10:00:00Z");
    const plain = rebaseDeep({ firstSeen: "2026-11-12T10:00:00Z" }, DAY) as { firstSeen: string };
    expect(plain.firstSeen).toBe("2026-11-12T10:00:00Z");
  });

  it("passes primitives and null through", () => {
    expect(rebaseDeep(null, DAY)).toBeNull();
    expect(rebaseDeep("x", DAY)).toBe("x");
    expect(rebaseDeep(7, DAY)).toBe(7);
  });
});
