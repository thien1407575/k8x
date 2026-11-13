/**
 * CS-06b-2a acceptance tests — label cell text for `-L` / `--show-labels`
 * (openspec/changes/cs-06b-2a-ns-subset-labels/design.md §Label columns).
 */
import { describe, expect, it } from "vitest";
import type { PodLabels } from "../bindings";
import { LABEL_MISSING, LABEL_TRUNCATED, LABELS_HEADER, labelIndex, labelValue, labelsText } from "./labels";

const L: PodLabels = {
  items: [
    { key: "app", value: "checkout" },
    { key: "vault-token", value: "***REDACTED***" },
    { key: "tier", value: "" },
  ],
  truncated: false,
};

describe("labels", () => {
  it("constants", () => {
    expect(LABELS_HEADER).toBe("Labels");
    expect(LABEL_MISSING).toBe("—");
    expect(LABEL_TRUNCATED).toBe("…");
  });

  it("labelValue: value, empty for an absent key, missing marker when unknown", () => {
    expect(labelValue(L, "app")).toBe("checkout");
    expect(labelValue(L, "vault-token")).toBe("***REDACTED***");
    expect(labelValue(L, "tier")).toBe("");
    expect(labelValue(L, "nope")).toBe("");
    expect(labelValue(undefined, "app")).toBe(LABEL_MISSING);
  });

  it("labelsText: kubectl k=v list, <none>, truncation marker, missing marker", () => {
    expect(labelsText(L)).toBe("app=checkout,vault-token=***REDACTED***,tier=");
    expect(labelsText({ ...L, truncated: true })).toBe("app=checkout,vault-token=***REDACTED***,tier=,…");
    expect(labelsText({ items: [], truncated: false })).toBe("<none>");
    expect(labelsText({ items: [], truncated: true })).toBe("…");
    expect(labelsText(undefined)).toBe(LABEL_MISSING);
  });

  it("labelIndex keys by namespace/name and skips entries without labels", () => {
    const idx = labelIndex([
      { row: { namespace: "web", name: "a" }, labels: L },
      { row: { namespace: "api", name: "a" } },
    ]);
    expect([...idx.keys()]).toEqual(["web/a"]);
    expect(idx.get("web/a")).toBe(L);
  });
});
