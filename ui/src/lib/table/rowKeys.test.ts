/**
 * CS-08a acceptance tests — row letter keys / navigation keys (UXR-5,
 * ui-shell §6.3; openspec/changes/cs-08a-row-keys-describe/design.md).
 */
import { describe, expect, it } from "vitest";
import {
  ROW_ACTIONS,
  ROW_ACTION_KEYS,
  ROW_ACTION_LABELS,
  notAvailableHint,
  rowActionForKey,
  rowMoveForKey,
  type KeyLike,
} from "./rowKeys";

const k = (key: string, mods: Partial<Omit<KeyLike, "key">> = {}): KeyLike => ({
  key,
  shiftKey: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  ...mods,
});

describe("rowActionForKey", () => {
  it("maps the UXR-5 letters", () => {
    expect(rowActionForKey(k("Enter"))).toBe("inspect");
    expect(rowActionForKey(k("d"))).toBe("describe");
    expect(rowActionForKey(k("l"))).toBe("logs");
    expect(rowActionForKey(k("s"))).toBe("shell");
    expect(rowActionForKey(k("y"))).toBe("yaml");
    expect(rowActionForKey(k("F", { shiftKey: true }))).toBe("portForward");
  });

  it("ignores any Ctrl/Meta/Alt chord", () => {
    for (const mod of ["ctrlKey", "metaKey", "altKey"] as const) {
      for (const key of ["Enter", "d", "l", "s", "y", "F"]) {
        expect(rowActionForKey(k(key, { [mod]: true, shiftKey: key === "F" }))).toBeNull();
      }
    }
  });

  it("is exact: Shift changes the meaning, plain f is nothing", () => {
    expect(rowActionForKey(k("f"))).toBeNull();
    expect(rowActionForKey(k("D", { shiftKey: true }))).toBeNull();
    expect(rowActionForKey(k("L", { shiftKey: true }))).toBeNull();
    expect(rowActionForKey(k("Enter", { shiftKey: true }))).toBeNull();
  });

  it("never binds the chord prefix, view keys or destructive keys", () => {
    for (const key of ["g", "/", "r", "Delete", "Backspace", "k", "x", "Escape", " "]) {
      expect(rowActionForKey(k(key))).toBeNull();
    }
    expect(rowActionForKey(k("d", { ctrlKey: true }))).toBeNull();
    expect(rowActionForKey(k("k", { ctrlKey: true }))).toBeNull();
  });
});

describe("rowMoveForKey", () => {
  it("maps arrows, paging and home/end", () => {
    expect(rowMoveForKey(k("ArrowUp"))).toBe("up");
    expect(rowMoveForKey(k("ArrowDown"))).toBe("down");
    expect(rowMoveForKey(k("PageUp"))).toBe("pageUp");
    expect(rowMoveForKey(k("PageDown"))).toBe("pageDown");
    expect(rowMoveForKey(k("Home"))).toBe("home");
    expect(rowMoveForKey(k("End"))).toBe("end");
    expect(rowMoveForKey(k("ArrowDown", { shiftKey: true }))).toBe("down");
  });

  it("ignores modifiers other than Shift and every other key", () => {
    expect(rowMoveForKey(k("ArrowDown", { altKey: true }))).toBeNull();
    expect(rowMoveForKey(k("ArrowUp", { ctrlKey: true }))).toBeNull();
    expect(rowMoveForKey(k("Home", { metaKey: true }))).toBeNull();
    expect(rowMoveForKey(k("ArrowLeft"))).toBeNull();
    expect(rowMoveForKey(k("j"))).toBeNull();
  });
});

describe("labels and hints", () => {
  it("covers every action exactly once", () => {
    expect([...ROW_ACTIONS].sort()).toEqual(Object.keys(ROW_ACTION_LABELS).sort());
    expect([...ROW_ACTIONS].sort()).toEqual(Object.keys(ROW_ACTION_KEYS).sort());
  });

  it("formats the not-available hint", () => {
    expect(notAvailableHint("shell")).toBe("Shell (s) is not available yet");
    expect(notAvailableHint("yaml")).toBe("YAML (y) is not available yet");
    expect(notAvailableHint("portForward")).toBe("Port forward (Shift+F) is not available yet");
  });
});
