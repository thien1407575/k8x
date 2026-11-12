/**
 * CS-08a acceptance tests — keyed row selection (UXR-5;
 * openspec/changes/cs-08a-row-keys-describe/design.md §TypeScript).
 */
import { describe, expect, it } from "vitest";
import { moveSelection, reconcileSelection, rowKey } from "./selection";

const KEYS = ["ns/a", "ns/b", "ns/c", "ns/d", "ns/e"];

describe("rowKey", () => {
  it("is namespace/name", () => {
    expect(rowKey({ namespace: "checkout", name: "api-1" })).toBe("checkout/api-1");
  });
});

describe("moveSelection", () => {
  it("returns null for an empty table", () => {
    for (const m of ["up", "down", "home", "end", "pageUp", "pageDown"] as const) {
      expect(moveSelection([], null, m, 10)).toBeNull();
      expect(moveSelection([], "ns/a", m, 10)).toBeNull();
    }
  });

  it("starts at the first row (End starts at the last)", () => {
    expect(moveSelection(KEYS, null, "down", 10)).toBe("ns/a");
    expect(moveSelection(KEYS, null, "up", 10)).toBe("ns/a");
    expect(moveSelection(KEYS, null, "home", 10)).toBe("ns/a");
    expect(moveSelection(KEYS, null, "pageDown", 10)).toBe("ns/a");
    expect(moveSelection(KEYS, null, "end", 10)).toBe("ns/e");
    expect(moveSelection(KEYS, "gone/x", "down", 10)).toBe("ns/a");
    expect(moveSelection(KEYS, "gone/x", "end", 10)).toBe("ns/e");
  });

  it("moves one row and clamps at the edges (no wrap)", () => {
    expect(moveSelection(KEYS, "ns/b", "down", 10)).toBe("ns/c");
    expect(moveSelection(KEYS, "ns/b", "up", 10)).toBe("ns/a");
    expect(moveSelection(KEYS, "ns/a", "up", 10)).toBe("ns/a");
    expect(moveSelection(KEYS, "ns/e", "down", 10)).toBe("ns/e");
  });

  it("pages by pageSize (min 1) and jumps home/end", () => {
    expect(moveSelection(KEYS, "ns/a", "pageDown", 2)).toBe("ns/c");
    expect(moveSelection(KEYS, "ns/d", "pageDown", 2)).toBe("ns/e");
    expect(moveSelection(KEYS, "ns/d", "pageUp", 2)).toBe("ns/b");
    expect(moveSelection(KEYS, "ns/b", "pageUp", 2)).toBe("ns/a");
    expect(moveSelection(KEYS, "ns/b", "pageDown", 0)).toBe("ns/c");
    expect(moveSelection(KEYS, "ns/c", "home", 2)).toBe("ns/a");
    expect(moveSelection(KEYS, "ns/c", "end", 2)).toBe("ns/e");
  });
});

describe("reconcileSelection", () => {
  it("keeps nothing selected when nothing was", () => {
    expect(reconcileSelection(KEYS, null, 3)).toBeNull();
  });

  it("follows the row by key when it moved", () => {
    expect(reconcileSelection(["ns/c", "ns/a", "ns/b"], "ns/b", 1)).toBe("ns/b");
  });

  it("keeps the cursor index when the selected row disappeared", () => {
    expect(reconcileSelection(["ns/a", "ns/b", "ns/d", "ns/e"], "ns/c", 2)).toBe("ns/d");
    expect(reconcileSelection(["ns/a", "ns/b"], "ns/e", 4)).toBe("ns/b");
    expect(reconcileSelection(["ns/a"], "ns/x", -3)).toBe("ns/a");
    expect(reconcileSelection([], "ns/a", 0)).toBeNull();
  });
});
