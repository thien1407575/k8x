/**
 * CS-21-1 acceptance — `workbench.toggleSideBar` (28th registry id, Ctrl+B;
 * proposal.md Q-toggle, spec-owner ruling A 2026-11-16). Sibling of
 * `workbench.toggleAuxBar`; no args, no cluster/context argument (DECISIONS #34).
 * The agent rule is unchanged: only the pre-existing forbidden set stays
 * forbidden (registry.goto.test.ts pins that list).
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_IDS, createCommandRegistry } from "./registry";
import { DEFAULT_KEYBINDINGS, resolveKeybinding } from "./keybindings";
import { parseWhen } from "./when";

const ID = "workbench.toggleSideBar";
const idOf = (c: { id: string }) => c.id;

describe("workbench.toggleSideBar (CS-21-1)", () => {
  it("is the 7th-from-last registry id (newWindow, 4 CS-22 commands and workbench.newTerminal follow)", () => {
    // evolved by cs-25-2 (planner edit, OQ-25-6): the total-count pin was dropped; the position pin below stays.
    // evolved by cs-22 (planner edit, IA-22-4-d): 4 workload commands (D12) are appended after newWindow — position -2 became -6.
    // evolved by merge cs-26 (IA-26-merge-b): workbench.newTerminal (CS-26-5) appended last — position -6 became -7.
    // evolved by cs-31 (planner edit, IA-31-3-b): the 7 CS-31 layout ids are appended last - position -7 became -14.
    expect(COMMAND_IDS[COMMAND_IDS.length - 14]).toBe(ID);
    expect(COMMANDS.map(idOf)).toEqual([...COMMAND_IDS]);
  });

  it("descriptor: Workbench, no args, not mutating, agent-allowed (like toggleAuxBar)", () => {
    expect(COMMANDS.find((c) => c.id === (ID as string))).toEqual({
      id: ID,
      title: "Toggle Sidebar",
      category: "Workbench",
      when: "",
      mutating: false,
      agentAllowed: true,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
      cliEquivalent: null,
    });
  });

  it("is bound to Ctrl/Cmd+B, handledBy global, not while a terminal has focus (readline/tmux Ctrl+B)", () => {
    const rows = DEFAULT_KEYBINDINGS.filter((k) => (k.command as string) === ID);
    expect(rows).toEqual([{ key: "mod+b", command: ID, when: "!terminalFocus", handledBy: "global" }]);
    expect(() => parseWhen(rows[0].when)).not.toThrow();
    // exactly one binding owns mod+b
    expect(DEFAULT_KEYBINDINGS.filter((k) => k.key === "mod+b")).toHaveLength(1);
  });

  it("Ctrl+B resolves to the command from the grid, not from a terminal", () => {
    const base = {
      inputFocus: false,
      tableFocus: true,
      terminalFocus: false,
      editorFocus: false,
      paletteOpen: false,
      isMac: false,
      clusterConnected: true,
    };
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+b", base)?.command).toBe(ID);
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+b", { ...base, terminalFocus: true })).toBeNull();
  });

  it("dispatch: palette/keyboard/menu/agent all reach the handler; extra args are rejected", () => {
    const reg = createCommandRegistry();
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [ID]: handler } as never);
    const ctx = { clusterConnected: true, hasTabs: true };
    for (const source of ["keyboard", "palette", "menu", "agent"] as const) {
      expect(reg.dispatch({ id: ID as never, args: {}, source }, ctx)).toMatchObject({ ok: true });
    }
    expect(handler).toHaveBeenCalledTimes(4);
    for (const args of [{ clusterId: "x" }, { context: "x" }]) {
      expect(reg.dispatch({ id: ID as never, args, source: "palette" }, ctx)).toMatchObject({ ok: false, code: "invalidArgs" });
    }
  });
});
