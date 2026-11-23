/**
 * CS-30 30-3 acceptance — `workbench.openCliBar` + `terminal.focusLastChip`
 * (ui-ux.md §5, design.md §4, tasks.md Q6/Q18/Q19). Planner-owned —
 * READ-ONLY for implementers. New ids are not in the `CommandId` union until
 * the implementer adds them, so lookups go through `string`.
 */
import { describe, expect, it, vi } from "vitest";
import { COMMAND_ID_PATTERN, COMMAND_IDS, COMMANDS, createCommandRegistry, type CommandId } from "./registry";
import { chordOf, DEFAULT_KEYBINDINGS, resolveKeybinding } from "./keybindings";
import { whenMatches } from "./when";

const OPEN = "workbench.openCliBar";
const CHIP = "terminal.focusLastChip";
const asId = (id: string) => id as string as CommandId;
const desc = (id: string) => {
  const d = COMMANDS.find((c) => (c.id as string) === id);
  if (d === undefined) throw new Error(`${id} is not in COMMANDS`);
  return d;
};
const CONNECTED = { clusterConnected: true, hasTabs: true };

describe.each([OPEN, CHIP])("%s descriptor", (id) => {
  it("is cataloged once, never for agents, not mutating, no arguments", () => {
    expect(COMMAND_IDS.filter((i) => (i as string) === id)).toHaveLength(1);
    expect(desc(id)).toMatchObject({
      id,
      mutating: false,
      agentAllowed: false,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
    });
    expect(COMMAND_ID_PATTERN.test(id)).toBe(true);
  });

  it("an agent is refused before any handler runs; keyboard/palette/menu may run it", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [id]: handler } as never);
    expect(reg.dispatch({ id: asId(id), args: {}, source: "agent" }, CONNECTED)).toMatchObject({
      ok: false,
      code: "agentForbidden",
    });
    expect(handler).not.toHaveBeenCalled();
    for (const source of ["keyboard", "palette", "menu"] as const) {
      expect(reg.dispatch({ id: asId(id), args: {}, source }, CONNECTED)).toMatchObject({ ok: true });
    }
    expect(reg.dispatch({ id: asId(id), args: { text: "x" }, source: "palette" }, CONNECTED)).toMatchObject({
      ok: false,
      code: "invalidArgs",
    });
  });

  it("is inserted before workbench.toggleSideBar (newWindow stays last, toggleSideBar second-to-last)", () => {
    expect(COMMAND_IDS.indexOf(asId(id))).toBeGreaterThanOrEqual(0);
    expect(COMMAND_IDS.indexOf(asId(id))).toBeLessThan(COMMAND_IDS.indexOf("workbench.toggleSideBar"));
  });
});

describe("`:` opens the CLI bar", () => {
  const bindings = DEFAULT_KEYBINDINGS.filter((b) => (b.command as string) === OPEN);
  const free = { ...CONNECTED, terminalFocus: false, inputFocus: false, editorFocus: false, tableFocus: false };

  it("is one global `:` binding with no fixed args", () => {
    expect(bindings).toHaveLength(1);
    expect(bindings[0]).toMatchObject({ key: ":", handledBy: "global" });
    expect(bindings[0].args).toBeUndefined();
  });

  it("`Shift+;` normalizes to the `:` chord", () => {
    expect(chordOf({ key: ":", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true })).toBe(":");
  });

  it("fires only when !inputFocus && !terminalFocus && !editorFocus", () => {
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, ":", free)?.command).toBe(OPEN);
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, ":", { ...free, terminalFocus: true })).toBeNull();
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, ":", { ...free, inputFocus: true })).toBeNull();
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, ":", { ...free, editorFocus: true })).toBeNull();
  });
});

describe("terminal.focusLastChip keybinding (Q6/Q18 — constraints, not a letter)", () => {
  const binding = DEFAULT_KEYBINDINGS.find((b) => (b.command as string) === CHIP);
  const inTerm = { ...CONNECTED, terminalFocus: true, inputFocus: false, tableFocus: false };
  const outside = { ...inTerm, terminalFocus: false };

  it("exists as one global Shift-bearing chord without alt", () => {
    expect(DEFAULT_KEYBINDINGS.filter((b) => (b.command as string) === CHIP)).toHaveLength(1);
    expect(binding).toBeDefined();
    expect(binding?.handledBy).toBe("global");
    expect(binding?.key).toMatch(/^mod\+shift\+[a-z]$/);
    expect(binding?.key.includes("alt")).toBe(false);
  });

  it("does not take a chord another global command already owns (Ctrl+Shift+O is switchNamespace)", () => {
    expect(binding?.key).not.toBe("mod+shift+o");
    const others = DEFAULT_KEYBINDINGS.filter((b) => b !== binding && b.handledBy === "global").map((b) => b.key);
    expect(others).not.toContain(binding?.key);
    // the existing pins stay: Ctrl+Shift+O still switches namespace outside the terminal, passes through inside
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+o", outside)?.command).toBe("workbench.switchNamespace");
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+o", inTerm)).toBeNull();
  });

  it("resolves only while a terminal has focus", () => {
    const key = binding?.key ?? "";
    expect(whenMatches(binding?.when ?? "", inTerm)).toBe(true);
    expect(whenMatches(binding?.when ?? "", outside)).toBe(false);
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, key, inTerm)?.command).toBe(CHIP);
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, key, outside)).toBeNull();
  });
});
