/**
 * CS-53 acceptance — `helm` is a normal tab kind (design.md §1, R-53-1). Planner-owned, READ-ONLY.
 * Fails today: "helm" is not in ACTIVITY_KINDS and has no tab title parts.
 */
import { describe, expect, it } from "vitest";
import { ACTIVITY_KINDS, type Activity } from "./activity";
import { tabTitleParts } from "./tabTitle";

const helm = (over: Partial<Activity> = {}): Activity =>
  ({
    id: "a-1",
    kind: "helm",
    clusterId: "kiri-dev",
    namespace: "*",
    target: "",
    zone: "main",
    pinned: false,
    sessionId: null,
    ...over,
  }) as Activity;

describe("helm activity kind", () => {
  it("is in the closed kind enum", () => {
    expect((ACTIVITY_KINDS as readonly string[]).includes("helm")).toBe(true);
  });

  it("tab title: small line 'helm', main line = scope, neutral colour", () => {
    const t = tabTitleParts(helm());
    expect(t.kindShort).toBe("helm");
    expect(t.name).toBe("all namespaces");
    expect(t.colorVar).toBe("--color-group-neutral");
  });

  it("release detail tab names the release", () => {
    expect(tabTitleParts(helm({ target: "release/shop/checkout-api" })).name).toBe("checkout-api");
  });
});
