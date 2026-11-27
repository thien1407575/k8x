/** CS-35 35-7b: typed accessors for the table.* settings (review-35-7a L3 guard tests). */
import { describe, expect, it } from "vitest";
import {
  TABLE_HIDDEN_ROWS_OPTIONS,
  TABLE_ROW_MENU_OPTIONS,
  TABLE_SORT_CYCLE_OPTIONS,
  parseConfirmThreshold,
  tableSettingsOf,
} from "./tableSettings";
import { DEFAULT_SETTINGS } from "./settings";

describe("parseConfirmThreshold", () => {
  it("accepts 0 (off) and integers 5..50", () => {
    expect(parseConfirmThreshold("0")).toBe(0);
    expect(parseConfirmThreshold("5")).toBe(5);
    expect(parseConfirmThreshold(" 10 ")).toBe(10);
    expect(parseConfirmThreshold("50")).toBe(50);
  });
  it("rejects out-of-range, fractional, signed, exponent and non-numeric input", () => {
    for (const bad of ["", " ", "1", "4", "51", "-5", "-0", "+10", "10.5", "1e1", "0x10", "abc", "10 5", "NaN", "Infinity"]) {
      expect(parseConfirmThreshold(bad), bad).toBeNull();
    }
  });
});

describe("tableSettingsOf", () => {
  it("returns the typed view of valid values", () => {
    expect(tableSettingsOf(DEFAULT_SETTINGS)).toEqual({
      sortCycle: "threeState",
      confirmTypeThreshold: 10,
      hiddenRowsOnFilter: "unselect",
      rowMenuHover: "hover",
    });
  });
  it("falls back to defaults for invalid values (fail closed: threshold 10)", () => {
    const bad = {
      ...DEFAULT_SETTINGS,
      tableSortCycle: "x",
      tableConfirmTypeThreshold: 3,
      tableHiddenRowsOnFilter: "y",
      tableRowMenuHover: "z",
    } as unknown as typeof DEFAULT_SETTINGS;
    expect(tableSettingsOf(bad)).toEqual({
      sortCycle: "threeState",
      confirmTypeThreshold: 10,
      hiddenRowsOnFilter: "unselect",
      rowMenuHover: "hover",
    });
  });
  it("option lists mirror the wire enums", () => {
    expect(TABLE_SORT_CYCLE_OPTIONS.map((o) => o.value)).toEqual(["threeState", "twoState"]);
    expect(TABLE_HIDDEN_ROWS_OPTIONS.map((o) => o.value)).toEqual(["unselect", "keep"]);
    expect(TABLE_ROW_MENU_OPTIONS.map((o) => o.value)).toEqual(["hover", "always"]);
  });
});
