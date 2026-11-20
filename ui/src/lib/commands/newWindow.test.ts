/**
 * CS-23-4 acceptance (planner-owned, READ-ONLY) - `workbench.newWindow`
 * (29th registry id), its `mod+shift+n` pin (design.md 23-4, OQ-4) and the
 * relocation of `workbench.switchNamespace`.
 *
 * OQ-23-4-1: design OQ-4 proposed `mod+alt+n` for switchNamespace, but the
 * frozen pin "no Ctrl+Alt binding exists (AltGr)" (keybindings.test.ts) forbids
 * any `mod+alt+*` chord. These tests pin only the invariants (not mod+shift+n,
 * not mod+alt+*, global, unique, !terminalFocus); recommended chord:
 * `mod+shift+o` (see tasks.md).
 */
import { describe, expect, it } from "vitest";
import { COMMANDS, COMMAND_IDS } from "./registry";
import { DEFAULT_KEYBINDINGS, keybindingLabel, resolveKeybinding } from "./keybindings";
import { validateArgs } from "./schema";

const ID: string = "workbench.newWindow";
const BASE = {
  inputFocus: false,
  tableFocus: false,
  terminalFocus: false,
  editorFocus: false,
  paletteOpen: false,
  isMac: false,
  clusterConnected: true,
};

describe("workbench.newWindow registry entry (CS-23-4)", () => {
  // evolved by cs-22 (planner edit, IA-22-4-e): the 4 workload commands (D12) are appended after newWindow;
  // evolved by merge cs-26 (IA-26-merge-b): workbench.newTerminal (CS-26-5) is appended after them, so newWindow
  // is now the 6th-from-last id; the COMMANDS/COMMAND_IDS parallel-order invariant is unchanged.
  it("is the 6th-from-last id (4 CS-22 commands + workbench.newTerminal follow), in COMMANDS and COMMAND_IDS", () => {
    // evolved by cs-25-2 (planner edit, OQ-25-6): pure total-count pin replaced by an invariant.
    expect(COMMANDS.length).toBe(COMMAND_IDS.length);
    // evolved by cs-31 (planner edit, IA-31-3-b): the 7 CS-31 layout ids are appended last - positions shift by 7.
    expect<string>(COMMAND_IDS[COMMAND_IDS.length - 13]).toBe(ID);
    expect<string>(COMMANDS[COMMANDS.length - 13].id).toBe(ID);
    expect<string[]>(COMMAND_IDS.slice(-12, -7)).toEqual([
      "resource.rolloutUndo",
      "resource.cordon",
      "resource.uncordon",
      "resource.drain",
      "workbench.newTerminal",
    ]);
  });

  it("is a user-only, non-mutating, argument-less Workbench command available with no cluster", () => {
    expect(COMMANDS.find((c) => c.id === ID)).toEqual({
      id: ID,
      title: "New window",
      category: "Workbench",
      when: "",
      mutating: false,
      agentAllowed: false,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
      cliEquivalent: null,
    });
  });
});

describe("keybindings (CS-23-4, OQ-4)", () => {
  it("mod+shift+n is workbench.newWindow (global, !terminalFocus, no fixed args)", () => {
    const b = DEFAULT_KEYBINDINGS.find((x) => x.key === "mod+shift+n");
    expect(b).toMatchObject({ command: ID, when: "!terminalFocus", handledBy: "global" });
    expect(b?.args).toBeUndefined();
    const d = COMMANDS.find((c) => c.id === ID);
    expect(d !== undefined && validateArgs(d.args, b?.args).ok).toBe(true);
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+n", BASE)?.command).toBe(ID);
  });

  it("terminal focus still passes Ctrl+Shift+N through (readline)", () => {
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+n", { ...BASE, terminalFocus: true })).toBeNull();
  });

  it("displays Ctrl+Shift+N / Cmd+Shift+N for newWindow", () => {
    expect(keybindingLabel(DEFAULT_KEYBINDINGS, ID as never, false)).toBe("Ctrl+Shift+N");
    expect(keybindingLabel(DEFAULT_KEYBINDINGS, ID as never, true)).toBe("Cmd+Shift+N");
  });

  it("switchNamespace keeps a global !terminalFocus chord, moved off mod+shift+n and off any mod+alt+* (AltGr)", () => {
    const b = DEFAULT_KEYBINDINGS.find((x) => x.command === "workbench.switchNamespace");
    expect(b).toMatchObject({ when: "!terminalFocus", handledBy: "global" });
    expect(b?.key).not.toBe("mod+shift+n");
    expect(b?.key.startsWith("mod+alt+")).toBe(false);
  });

  it("no two global bindings share a chord", () => {
    const keys = DEFAULT_KEYBINDINGS.filter((x) => x.handledBy === "global").map((x) => x.key);
    expect(new Set(keys).size).toBe(keys.length);
  });
});
