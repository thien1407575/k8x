import { describe, expect, it } from "vitest";
import { applyColumnPrefs } from "./columns";

const names = ["Name", "Ready", "Status", "Restarts", "Age", "Node"];
const defaults = [0, 1, 2, 3, 4]; // Node is optional (hidden by default)

describe("applyColumnPrefs (CS-35 35-3)", () => {
  it("empty prefs keep the default indices untouched", () => {
    expect(applyColumnPrefs(names, defaults, { visible: null, order: [] })).toEqual(defaults);
  });

  it("explicit visible list shows optional columns and hides others", () => {
    expect(applyColumnPrefs(names, defaults, { visible: ["Name", "Node", "Age"], order: [] })).toEqual([0, 4, 5]);
  });

  it("Name can never be hidden and stays first", () => {
    expect(applyColumnPrefs(names, defaults, { visible: ["Status"], order: ["Status"] })).toEqual([0, 2]);
  });

  it("order puts listed columns first (after Name), the rest keep table order", () => {
    expect(applyColumnPrefs(names, defaults, { visible: null, order: ["Age", "Status"] })).toEqual([0, 4, 2, 1, 3]);
  });

  it("unknown names in prefs are ignored", () => {
    expect(applyColumnPrefs(names, defaults, { visible: ["Name", "Gone"], order: ["Gone"] })).toEqual([0]);
  });
});
