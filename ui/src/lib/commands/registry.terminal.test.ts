/**
 * CS-10a acceptance — terminal commands + keybinding (design.md §4.1).
 * Planner-owned — READ-ONLY for implementers. (Descriptor/binding data is
 * already in the `[red]` commit; these guard the frozen contract.)
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, createCommandRegistry } from "./registry";
import { DEFAULT_KEYBINDINGS, resolveKeybinding } from "./keybindings";

const desc = (id: string) => {
  const d = COMMANDS.find((c) => c.id === id);
  if (d === undefined) throw new Error(id);
  return d;
};

const CONNECTED = { clusterConnected: true, hasTabs: true };

describe("workbench.toggleTerminal", () => {
  it("is frozen: no args, connected only, never for agents, no CLI form", () => {
    expect(desc("workbench.toggleTerminal")).toEqual({
      id: "workbench.toggleTerminal",
      title: "Toggle Terminal",
      category: "Workbench",
      when: "clusterConnected",
      mutating: false,
      agentAllowed: false,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
      cliEquivalent: null,
    });
  });

  it("an agent is refused before any handler runs; the user can toggle", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ "workbench.toggleTerminal": handler });
    expect(reg.dispatch({ id: "workbench.toggleTerminal", args: {}, source: "agent" }, CONNECTED)).toEqual({
      ok: false,
      id: "workbench.toggleTerminal",
      code: "agentForbidden",
      message: "workbench.toggleTerminal is not available to agents",
    });
    expect(handler).not.toHaveBeenCalled();
    for (const source of ["keyboard", "palette", "menu"] as const) {
      expect(reg.dispatch({ id: "workbench.toggleTerminal", args: {}, source }, CONNECTED)).toMatchObject({ ok: true });
    }
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it("rejects any argument (no context / cluster / kubeconfig / program)", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    reg.setHandlers({ "workbench.toggleTerminal": () => ({ ok: true }) });
    for (const args of [{ context: "prod" }, { clusterId: "x" }, { kubeconfig: "/tmp/k" }, { program: "bash" }]) {
      expect(reg.dispatch({ id: "workbench.toggleTerminal", args, source: "palette" }, CONNECTED)).toMatchObject({
        ok: false,
        code: "invalidArgs",
      });
    }
  });

  it("is disabled without a connected cluster", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    reg.setHandlers({ "workbench.toggleTerminal": () => ({ ok: true }) });
    expect(reg.isEnabled("workbench.toggleTerminal", { clusterConnected: false })).toBe(false);
    expect(reg.isEnabled("workbench.toggleTerminal", CONNECTED)).toBe(true);
  });

  it("has no default keybinding in 10a (chord needs sequence support — Q3)", () => {
    expect(DEFAULT_KEYBINDINGS.some((b) => b.command === "workbench.toggleTerminal")).toBe(false);
  });
});

describe("workbench.focusMain + terminalFocus", () => {
  it("is frozen and open to agents (moves focus only)", () => {
    expect(desc("workbench.focusMain")).toMatchObject({
      title: "Focus Main Area",
      category: "Workbench",
      when: "",
      mutating: false,
      agentAllowed: true,
      cliEquivalent: null,
    });
    expect(DEFAULT_KEYBINDINGS.filter((b) => b.command === "workbench.focusMain")).toEqual([
      { key: "mod+shift+m", command: "workbench.focusMain", when: "terminalFocus", handledBy: "global" },
    ]);
  });

  it("mod+shift+m resolves only while a terminal has focus", () => {
    const inTerm = { ...CONNECTED, terminalFocus: true, inputFocus: false, tableFocus: false };
    const outside = { ...CONNECTED, terminalFocus: false };
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+m", inTerm)?.command).toBe("workbench.focusMain");
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+m", outside)).toBeNull();
  });

  it("shell-owned chords pass through to the terminal; Shift/Cmd globals still fire", () => {
    const inTerm = { ...CONNECTED, terminalFocus: true, inputFocus: false, tableFocus: false };
    for (const key of ["mod+p", "mod+shift+k", "mod+shift+n", "mod+shift+o", "?", "/", "r", "l", "d", "enter", "escape"]) {
      expect(resolveKeybinding(DEFAULT_KEYBINDINGS, key, inTerm), key).toBeNull();
    }
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+shift+p", inTerm)?.command).toBe("workbench.showPalette");
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, "mod+j", inTerm)?.command).toBe("workbench.togglePanel");
  });
});
