/**
 * CS-16a acceptance — keybindings (ui-shell §6.3, §13.9, §13.11;
 * openspec/changes/cs-16a-palette-registry/design.md §keybindings.ts).
 */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_KEYBINDINGS,
  chordOf,
  focusFacts,
  formatChord,
  keybindingLabel,
  resolveKeybinding,
  type Keybinding,
} from "./keybindings";
import { COMMAND_IDS, COMMANDS } from "./registry";
import { validateArgs } from "./schema";
import { parseWhen } from "./when";

const ev = (key: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

const BASE = {
  inputFocus: false,
  tableFocus: false,
  terminalFocus: false,
  editorFocus: false,
  paletteOpen: false,
  isMac: false,
  clusterConnected: true,
};

describe("chordOf", () => {
  it("normalizes Ctrl and Cmd to mod, in mod+alt+shift order, lowercased", () => {
    expect(chordOf(ev("P", { ctrlKey: true, shiftKey: true }))).toBe("mod+shift+p");
    expect(chordOf(ev("p", { metaKey: true, shiftKey: true }))).toBe("mod+shift+p");
    expect(chordOf(ev("Y", { ctrlKey: true, shiftKey: true }))).toBe("mod+shift+y");
    expect(chordOf(ev("j", { ctrlKey: true }))).toBe("mod+j");
    expect(chordOf(ev("ArrowLeft", { altKey: true }))).toBe("alt+arrowleft");
    expect(chordOf(ev("x", { ctrlKey: true, altKey: true, shiftKey: true }))).toBe("mod+alt+shift+x");
  });

  it("drops Shift for printable non-letter characters", () => {
    expect(chordOf(ev("?", { shiftKey: true }))).toBe("?");
    expect(chordOf(ev("/"))).toBe("/");
    expect(chordOf(ev(":", { shiftKey: true }))).toBe(":");
  });

  it("keeps Shift for letters and named keys; maps space", () => {
    expect(chordOf(ev("F", { shiftKey: true }))).toBe("shift+f");
    expect(chordOf(ev("Enter", { shiftKey: true }))).toBe("shift+enter");
    expect(chordOf(ev("Escape"))).toBe("escape");
    expect(chordOf(ev(" "))).toBe("space");
  });

  it("returns null for bare modifiers and unusable keys", () => {
    for (const key of ["Control", "Shift", "Alt", "Meta", "AltGraph", "Dead", "Unidentified", "Process", ""]) {
      expect(chordOf(ev(key, { shiftKey: true })), key).toBeNull();
    }
  });
});

describe("DEFAULT_KEYBINDINGS (frozen P1 table)", () => {
  const table = DEFAULT_KEYBINDINGS.map((b) => [b.key, b.command, b.handledBy] as const);

  it("binds exactly the frozen chords", () => {
    expect(table).toEqual([
      ["mod+shift+p", "workbench.showPalette", "global"],
      ["mod+p", "workbench.quickOpen", "global"],
      ["mod+shift+k", "workbench.switchContext", "global"],
      ["mod+shift+n", "workbench.newWindow", "global"], // evolved by cs-23 (23-4f, design OQ-4)
      ["mod+shift+o", "workbench.switchNamespace", "global"], // evolved by cs-23 (23-4f, OQ-23-4-1: moved off mod+shift+n)
      ["?", "workbench.showKeybindings", "global"],
      ["alt+arrowleft", "workbench.navigateBack", "global"],
      ["alt+arrowright", "workbench.navigateForward", "global"],
      ["mod+j", "workbench.togglePanel", "global"],
      ["mod+shift+y", "workbench.toggleAuxBar", "global"],
      ["mod+shift+m", "workbench.focusMain", "global"], // CS-10a planner edit (design §4.1)
      ["mod+,", "workbench.openSettings", "global"], // evolved by cs-07 (planner edit, design §4.4)
      ["mod+b", "workbench.toggleSideBar", "global"], // evolved by cs-21 (planner edit, design §21-1 Ctrl+B)
      ["mod+`", "workbench.newTerminal", "global"], // evolved by cs-26 (IA-26-5-e, OQ-26-14; fallback mod+shift+` if the backtick clashes)
      ["/", "table.filter", "view"],
      ["escape", "table.filter.clear", "view"],
      ["r", "workbench.refresh", "view"],
      ["enter", "resource.openInspector", "view"],
      ["d", "resource.describe", "view"],
      ["l", "resource.logs", "view"],
      ["s", "resource.shell", "view"], // CS-10b planner edit (design §4.2)
      ["shift+f", "resource.portForward", "view"], // CS-11 planner edit (design §4.2)
      ["y", "resource.editYaml", "view"], // evolved by cs-09 (planner edit, design §4.2)
      [":", "workbench.openCliBar", "global"], // evolved by cs-30 (30-3, IA-30-3-a: Q6 `:` opens the CLI bar)
      ["mod+shift+h", "terminal.focusLastChip", "global"], // evolved by cs-30 (30-3, IA-30-3-a: Q18)
    ]);
  });

  it("Ctrl+K is NOT bound (§13.11) and no Ctrl+Alt binding exists (AltGr)", () => {
    expect(DEFAULT_KEYBINDINGS.some((b) => b.key === "mod+k")).toBe(false);
    expect(DEFAULT_KEYBINDINGS.some((b) => b.key.startsWith("mod+alt+"))).toBe(false);
  });

  it("every binding names a catalog command, parses, and its fixed args validate", () => {
    for (const b of DEFAULT_KEYBINDINGS) {
      expect(COMMAND_IDS).toContain(b.command);
      expect(parseWhen(b.when), b.key).not.toBeNull();
      const desc = COMMANDS.find((c) => c.id === b.command);
      expect(desc).toBeDefined();
      // Global bindings dispatch with their fixed args. View-handled row keys
      // (enter/d/l) get {namespace,name} from the selected row at dispatch
      // time, so they carry no fixed args (architect ruling, CS-16a).
      if (desc && b.handledBy === "global") expect(validateArgs(desc.args, b.args).ok, b.key).toBe(true);
      if (b.handledBy === "view") expect(b.args, b.key).toBeUndefined();
    }
  });

  it("no two global bindings share a chord", () => {
    const keys = DEFAULT_KEYBINDINGS.filter((b) => b.handledBy === "global").map((b) => b.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("bindings are JSON data", () => {
    expect(JSON.parse(JSON.stringify(DEFAULT_KEYBINDINGS))).toEqual(DEFAULT_KEYBINDINGS);
  });
});

describe("resolveKeybinding", () => {
  it("resolves global chords under their when-clause", () => {
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+p", BASE)?.command).toBe("workbench.showPalette");
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+p", BASE)?.args).toEqual({ text: ">" });
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+n", BASE)?.command).toBe("workbench.newWindow");
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+o", BASE)?.command).toBe("workbench.switchNamespace");
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+p", BASE)?.command).toBe("workbench.quickOpen");
  });

  it("? only fires outside inputs, editors, terminals and overlays", () => {
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "?", BASE)?.command).toBe("workbench.showKeybindings");
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "?", { ...BASE, tableFocus: true })?.command).toBe(
      "workbench.showKeybindings",
    );
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "?", { ...BASE, inputFocus: true })).toBeNull();
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "?", { ...BASE, paletteOpen: true })).toBeNull();
  });

  it("terminal focus passes Ctrl+P / Ctrl+Shift+K/N through (readline), keeps Ctrl+Shift+P", () => {
    const term = { ...BASE, terminalFocus: true };
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+p", term)).toBeNull();
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+k", term)).toBeNull();
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+n", term)).toBeNull();
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+p", term)?.command).toBe("workbench.showPalette");
  });

  it("keeps the CS-18a macOS Option+Arrow exemption in inputs", () => {
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "alt+arrowleft", { ...BASE, inputFocus: true })?.command).toBe(
      "workbench.navigateBack",
    );
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "alt+arrowleft", { ...BASE, isMac: true })?.command).toBe(
      "workbench.navigateBack",
    );
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "alt+arrowright", { ...BASE, isMac: true, inputFocus: true })).toBeNull();
  });

  it("never resolves view-handled keys globally", () => {
    const table = { ...BASE, tableFocus: true };
    for (const key of ["/", "r", "enter", "d", "l", "escape"]) {
      expect(resolveKeybinding(DEFAULT_KEYBINDINGS, key, table), key).toBeNull();
    }
  });

  it("unbound chords resolve to null", () => {
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+k", BASE)).toBeNull();
    // evolved by cs-30 (30-3, IA-30-3-a): `:` is now bound to the CLI bar (Q6); `;` stays unbound
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, ";", BASE)).toBeNull();
  });

  it("later bindings override earlier ones (user bindings are appended)", () => {
    const user: Keybinding = { key: "mod+shift+p", command: "workbench.quickOpen", when: "", handledBy: "global" };
    expect(resolveKeybinding([...DEFAULT_KEYBINDINGS, user], "mod+shift+p", BASE)?.command).toBe(
      "workbench.quickOpen",
    );
    const scoped: Keybinding = { ...user, when: "tableFocus" };
    expect(resolveKeybinding([...DEFAULT_KEYBINDINGS, scoped], "mod+shift+p", BASE)?.command).toBe(
      "workbench.showPalette",
    );
  });
});

describe("formatChord / keybindingLabel", () => {
  it("formats per platform", () => {
    expect(formatChord("mod+shift+p", false)).toBe("Ctrl+Shift+P");
    expect(formatChord("mod+shift+p", true)).toBe("Cmd+Shift+P");
    expect(formatChord("alt+arrowleft", false)).toBe("Alt+←");
    expect(formatChord("alt+arrowright", true)).toBe("Option+→");
    expect(formatChord("?", false)).toBe("?");
    expect(formatChord("escape", false)).toBe("Esc");
    expect(formatChord("enter", false)).toBe("Enter");
    expect(formatChord("shift+f", false)).toBe("Shift+F");
    expect(formatChord("mod+j", false)).toBe("Ctrl+J");
  });

  it("labels a command by its first binding", () => {
    expect(keybindingLabel(DEFAULT_KEYBINDINGS, "workbench.switchNamespace", false)).toBe("Ctrl+Shift+O");
    expect(keybindingLabel(DEFAULT_KEYBINDINGS, "workbench.refresh", false)).toBe("R");
    expect(keybindingLabel(DEFAULT_KEYBINDINGS, "workbench.closeAllTabs", false)).toBeNull();
  });
});

describe("focusFacts", () => {
  it("detects inputs, selects, textareas and contentEditable", () => {
    const input = document.createElement("input");
    const select = document.createElement("select");
    const area = document.createElement("textarea");
    const editable = document.createElement("div");
    editable.contentEditable = "true";
    document.body.append(input, select, area, editable);
    for (const el of [input, select, area]) expect(focusFacts(el)).toEqual({ inputFocus: true, tableFocus: false });
    expect(focusFacts(editable).inputFocus).toBe(editable.isContentEditable === true);
    document.body.replaceChildren();
  });

  it("detects the pods grid / pods view by semantic class, not test ids", () => {
    const view = document.createElement("div");
    view.className = "pods-view";
    const grid = document.createElement("div");
    grid.className = "pods-grid";
    const button = document.createElement("button");
    grid.append(button);
    const filter = document.createElement("input");
    view.append(grid, filter);
    const other = document.createElement("div");
    other.setAttribute("data-testid", "pods-view");
    document.body.append(view, other);
    expect(focusFacts(view)).toEqual({ inputFocus: false, tableFocus: true });
    expect(focusFacts(grid)).toEqual({ inputFocus: false, tableFocus: true });
    expect(focusFacts(button)).toEqual({ inputFocus: false, tableFocus: true });
    expect(focusFacts(filter)).toEqual({ inputFocus: true, tableFocus: false });
    expect(focusFacts(other)).toEqual({ inputFocus: false, tableFocus: false });
    expect(focusFacts(null)).toEqual({ inputFocus: false, tableFocus: false });
    expect(focusFacts(window)).toEqual({ inputFocus: false, tableFocus: false });
    document.body.replaceChildren();
  });
});
