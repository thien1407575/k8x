import { describe, expect, it } from "vitest";
import { EMPTY_PREFS, loadColumnPrefs, resetColumnPrefs, saveColumnPrefs, type PrefStore } from "./columnPrefs";

const KEY = "k8x.ui.columns.v1";

function memStore(): PrefStore {
  const raw = new Map<string, string>();
  return {
    getItem: (k) => raw.get(k) ?? null,
    setItem: (k, v) => void raw.set(k, v),
    removeItem: (k) => void raw.delete(k),
  };
}

describe("column prefs persistence (CS-35 35-3, ui-ux §5)", () => {
  it("returns defaults when nothing is stored", () => {
    expect(loadColumnPrefs("v1/pods", memStore())).toEqual(EMPTY_PREFS);
  });

  it("persists per kind, independently", () => {
    const s = memStore();
    saveColumnPrefs("v1/pods", { visible: ["Name", "Status"], order: ["Status", "Name"] }, s);
    saveColumnPrefs("apps/v1/deployments", { visible: ["Name"], order: [] }, s);
    expect(loadColumnPrefs("v1/pods", s)).toEqual({ visible: ["Name", "Status"], order: ["Status", "Name"] });
    expect(loadColumnPrefs("apps/v1/deployments", s)).toEqual({ visible: ["Name"], order: [] });
    expect(loadColumnPrefs("v1/nodes", s)).toEqual(EMPTY_PREFS);
  });

  it("reset removes only that kind", () => {
    const s = memStore();
    saveColumnPrefs("v1/pods", { visible: ["Name"], order: [] }, s);
    saveColumnPrefs("v1/nodes", { visible: ["Name"], order: [] }, s);
    resetColumnPrefs("v1/pods", s);
    expect(loadColumnPrefs("v1/pods", s)).toEqual(EMPTY_PREFS);
    expect(loadColumnPrefs("v1/nodes", s).visible).toEqual(["Name"]);
  });

  it("ignores corrupt or wrongly shaped storage", () => {
    const s = memStore();
    s.setItem(KEY, "not json");
    expect(loadColumnPrefs("v1/pods", s)).toEqual(EMPTY_PREFS);
    s.setItem(KEY, JSON.stringify({ "v1/pods": { visible: [1, 2], order: "x" } }));
    expect(loadColumnPrefs("v1/pods", s)).toEqual(EMPTY_PREFS);
  });

  it("does not throw when storage throws", () => {
    const deny = (): never => {
      throw new Error("denied");
    };
    const bad: PrefStore = { getItem: deny, setItem: deny, removeItem: deny };
    expect(loadColumnPrefs("v1/pods", bad)).toEqual(EMPTY_PREFS);
    expect(() => saveColumnPrefs("v1/pods", EMPTY_PREFS, bad)).not.toThrow();
    expect(() => resetColumnPrefs("v1/pods", bad)).not.toThrow();
  });
});
