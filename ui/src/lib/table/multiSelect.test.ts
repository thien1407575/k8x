/** CS-35 S7/S8 acceptance: multi-selection model. RED until 35-7b. */
import { describe, expect, it } from "vitest";
import { applyFilterToSelection, pruneToExisting, selectRange, toggleAllVisible, toggleKey } from "./multiSelect";

const keys = ["a", "b", "c", "d", "e"];

describe("multiSelect", () => {
  it("toggleKey adds and removes without mutating", () => {
    const s0: ReadonlySet<string> = new Set(["a"]);
    const s1 = toggleKey(s0, "b");
    expect([...s1].sort()).toEqual(["a", "b"]);
    expect([...s0]).toEqual(["a"]);
    expect([...toggleKey(s1, "a")]).toEqual(["b"]);
  });
  it("selectRange is inclusive in either direction", () => {
    expect([...selectRange(new Set(), keys, "b", "d")].sort()).toEqual(["b", "c", "d"]);
    expect([...selectRange(new Set(), keys, "d", "b")].sort()).toEqual(["b", "c", "d"]);
    expect([...selectRange(new Set(["a"]), keys, "c", "d")].sort()).toEqual(["a", "c", "d"]);
  });
  it("selectRange with an unknown anchor selects only the target", () => {
    expect([...selectRange(new Set(), keys, "zz", "c")]).toEqual(["c"]);
    expect([...selectRange(new Set(), keys, null, "c")]).toEqual(["c"]);
  });
  it("toggleAllVisible selects all, then clears, leaving hidden keys alone", () => {
    const hiddenSel: ReadonlySet<string> = new Set(["e"]);
    const all = toggleAllVisible(hiddenSel, ["a", "b"]);
    expect([...all].sort()).toEqual(["a", "b", "e"]);
    expect([...toggleAllVisible(all, ["a", "b"])]).toEqual(["e"]);
  });
  it("filter unselects hidden rows by default, keeps on request", () => {
    const sel: ReadonlySet<string> = new Set(["a", "b", "c"]);
    expect([...applyFilterToSelection(sel, ["a"], "unselect")]).toEqual(["a"]);
    expect([...applyFilterToSelection(sel, ["a"], "keep")].sort()).toEqual(["a", "b", "c"]);
  });
  it("pruneToExisting drops vanished rows", () => {
    expect([...pruneToExisting(new Set(["a", "zz"]), keys)]).toEqual(["a"]);
  });
});
