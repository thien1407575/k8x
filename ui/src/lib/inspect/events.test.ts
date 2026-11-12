/**
 * CS-08b-1 acceptance tests — pure Events helpers
 * (openspec/changes/cs-08b-inspector-events/design.md §TypeScript).
 */
import { describe, expect, it } from "vitest";
import type { KubeEvent } from "../api";
import {
  ageText,
  eventAgeText,
  eventMessageText,
  eventSourceText,
  eventTypeText,
  eventsHeading,
  isWarningEvent,
} from "./events";

const base: KubeEvent = {
  type: "Normal",
  reason: "Pulled",
  message: "Container image already present on machine",
  count: 1,
  source: "kubelet, worker-2",
  fieldPath: null,
  firstSeen: "2026-11-13T11:50:00Z",
  lastSeen: "2026-11-13T11:50:00Z",
  ageSecs: 600,
  firstAgeSecs: 600,
};
const ev = (over: Partial<KubeEvent>): KubeEvent => ({ ...base, ...over });

describe("ageText", () => {
  it("is kubectl-style and floors", () => {
    expect(ageText(null)).toBe("—");
    expect(ageText(0)).toBe("0s");
    expect(ageText(59)).toBe("59s");
    expect(ageText(60)).toBe("1m");
    expect(ageText(3599)).toBe("59m");
    expect(ageText(3600)).toBe("1h");
    expect(ageText(86_399)).toBe("23h");
    expect(ageText(86_400)).toBe("1d");
    expect(ageText(10 * 86_400 + 5)).toBe("10d");
  });
});

describe("eventAgeText", () => {
  it("single occurrence → age only", () => {
    expect(eventAgeText(ev({ ageSecs: 120, count: 1, firstAgeSecs: 120 }))).toBe("2m");
  });

  it("repeated → kubectl (xN over …)", () => {
    expect(eventAgeText(ev({ ageSecs: 120, count: 12, firstAgeSecs: 3600 }))).toBe("2m (x12 over 1h)");
  });

  it("repeated without first age → age only; no age → —", () => {
    expect(eventAgeText(ev({ ageSecs: 45, count: 3, firstAgeSecs: null }))).toBe("45s");
    expect(eventAgeText(ev({ ageSecs: null, count: 1, firstAgeSecs: null }))).toBe("—");
  });
});

describe("type / source / message", () => {
  it("type text and warning flag", () => {
    expect(eventTypeText(ev({ type: "Warning" }))).toBe("Warning");
    expect(eventTypeText(ev({ type: "Normal" }))).toBe("Normal");
    expect(eventTypeText(ev({ type: "Other" }))).toBe("Other");
    expect(isWarningEvent(ev({ type: "Warning" }))).toBe(true);
    expect(isWarningEvent(ev({ type: "Normal" }))).toBe(false);
    expect(isWarningEvent(ev({ type: "Other" }))).toBe(false);
  });

  it("source and message: — when absent, sanitized otherwise", () => {
    expect(eventSourceText(ev({ source: null }))).toBe("—");
    expect(eventSourceText(ev({ source: "" }))).toBe("—");
    expect(eventSourceText(ev({ source: "kubelet, worker-2" }))).toBe("kubelet, worker-2");
    expect(eventMessageText(ev({ message: null }))).toBe("—");
    const m = eventMessageText(ev({ message: "boom \u001b[31mred\u001b[0m ‮exe" }));
    expect(m).not.toContain("\u001b");
    expect(m).not.toContain("‮");
    expect(m).toContain("red");
  });
});

describe("eventsHeading", () => {
  it("counts events and warnings", () => {
    expect(eventsHeading({ events: [], truncated: false })).toBe("Events");
    expect(eventsHeading({ events: [ev({}), ev({})], truncated: false })).toBe("Events (2)");
    expect(eventsHeading({ events: [ev({ type: "Warning" }), ev({}), ev({})], truncated: false })).toBe(
      "Events (3 · 1 warning)",
    );
    expect(
      eventsHeading({ events: [ev({ type: "Warning" }), ev({ type: "Warning" })], truncated: true }),
    ).toBe("Events (2 · 2 warnings)");
  });
});
