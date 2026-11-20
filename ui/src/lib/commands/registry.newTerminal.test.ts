/**
 * CS-26-5 acceptance - `workbench.newTerminal` (30th and LAST registry id;
 * design.md R-26-8, OQ-26-14). Planner-owned - READ-ONLY for implementers.
 * Chord: `mod+\`` (OQ-26-14). If the backtick cannot be expressed or clashes,
 * the implementer escalates (fallback mod+shift+` needs a planner edit here).
 */
import { describe, expect, it, vi } from "vitest";
import { COMMANDS, COMMAND_IDS, createCommandRegistry } from "./registry";
import { DEFAULT_KEYBINDINGS, chordOf, keybindingLabel, resolveKeybinding } from "./keybindings";
import { validateArgs } from "./schema";

const ID = "workbench.newTerminal";
const CHORD = "mod+`";
const CONNECTED = { clusterConnected: true, hasTabs: true };
const BASE = {
  inputFocus: false,
  tableFocus: false,
  terminalFocus: false,
  editorFocus: false,
  paletteOpen: false,
  isMac: false,
  clusterConnected: true,
};

describe("workbench.newTerminal registry entry (CS-26-5)", () => {
  // evolved by merge cs-26 (IA-26-merge-b): the integration line already carries CS-22/25/29a ids, so the
  // total-count pin (30) became the COMMANDS/COMMAND_IDS parity invariant (as OQ-25-6); the LAST pin stays.
  // evolved by cs-31 (planner edit, IA-31-3-b): the 7 CS-31 layout commands are appended after it - position -1 became -8.
  it("is the last id before the 7 CS-31 layout ids, in COMMANDS and COMMAND_IDS", () => {
    expect(COMMANDS.length).toBe(COMMAND_IDS.length);
    expect<string>(COMMAND_IDS[COMMAND_IDS.length - 8]).toBe(ID);
    expect<string>(COMMANDS[COMMANDS.length - 8].id).toBe(ID);
  });

  it("descriptor is frozen: Workbench, connected only, not mutating, never for agents, no args, no CLI form", () => {
    expect(COMMANDS.find((c) => (c.id as string) === ID)).toEqual({
      id: ID,
      title: "New Terminal",
      category: "Workbench",
      when: "clusterConnected",
      mutating: false,
      agentAllowed: false,
      args: { type: "object", properties: {}, required: [], additionalProperties: false },
      cliEquivalent: null,
    });
  });

  it("is not in the agent-visible list (agentAllowed false)", () => {
    const agentVisible = COMMANDS.filter((c) => c.agentAllowed).map((c) => c.id as string);
    expect(agentVisible).not.toContain(ID);
  });

  it("an agent is refused before any handler runs; the user (keyboard/palette/menu) can run it", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    const handler = vi.fn(() => ({ ok: true as const }));
    reg.setHandlers({ [ID]: handler } as never);
    expect(reg.dispatch({ id: ID, args: {}, source: "agent" }, CONNECTED)).toEqual({
      ok: false,
      id: ID,
      code: "agentForbidden",
      message: `${ID} is not available to agents`,
    });
    expect(handler).not.toHaveBeenCalled();
    for (const source of ["keyboard", "palette", "menu"] as const) {
      expect(reg.dispatch({ id: ID, args: {}, source }, CONNECTED)).toMatchObject({ ok: true });
    }
    expect(handler).toHaveBeenCalledTimes(3);
  });

  it("rejects every argument (no context / cluster / kubeconfig / program)", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    reg.setHandlers({ [ID]: () => ({ ok: true }) } as never);
    for (const args of [{ context: "prod" }, { clusterId: "x" }, { kubeconfig: "/tmp/k" }, { program: "bash" }]) {
      expect(reg.dispatch({ id: ID, args, source: "palette" }, CONNECTED)).toMatchObject({
        ok: false,
        code: "invalidArgs",
      });
    }
  });

  it("is disabled without a connected cluster", () => {
    const reg = createCommandRegistry({ now: () => 1 });
    reg.setHandlers({ [ID]: () => ({ ok: true }) } as never);
    expect(reg.isEnabled(ID as never, { clusterConnected: false })).toBe(false);
    expect(reg.isEnabled(ID as never, CONNECTED)).toBe(true);
    expect(reg.dispatch({ id: ID, args: {}, source: "keyboard" }, { clusterConnected: false })).toMatchObject({
      ok: false,
      code: "disabled",
    });
  });
});

describe("workbench.newTerminal keybinding (CS-26-5, OQ-26-14)", () => {
  it("binds exactly one chord, mod+`, global, no fixed args", () => {
    const rows = DEFAULT_KEYBINDINGS.filter((k) => (k.command as string) === ID);
    expect(rows).toHaveLength(1);
    expect(rows[0].key).toBe(CHORD);
    expect(rows[0].handledBy).toBe("global");
    expect(rows[0].args).toBeUndefined();
    const desc = COMMANDS.find((c) => (c.id as string) === ID);
    expect(desc).toBeDefined();
    if (desc !== undefined) expect(validateArgs(desc.args, rows[0].args).ok).toBe(true);
  });

  it("no other global binding shares the chord", () => {
    const sameChord = DEFAULT_KEYBINDINGS.filter((k) => k.handledBy === "global" && k.key === CHORD);
    expect(sameChord.map((k) => k.command as string)).toEqual([ID]);
  });

  it("Ctrl+` / Cmd+` normalise to the chord and resolve to the command", () => {
    const ev = (extra: Record<string, boolean>) =>
      ({ key: "`", ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...extra }) as KeyboardEvent;
    expect(chordOf(ev({ ctrlKey: true }))).toBe(CHORD);
    expect(chordOf(ev({ metaKey: true }))).toBe(CHORD);
    expect(resolveKeybinding(DEFAULT_KEYBINDINGS, CHORD, BASE)?.command as string).toBe(ID);
  });

  it("is displayed as Ctrl+` / Cmd+`", () => {
    expect(keybindingLabel(DEFAULT_KEYBINDINGS, ID as never, false)).toBe("Ctrl+`");
    expect(keybindingLabel(DEFAULT_KEYBINDINGS, ID as never, true)).toBe("Cmd+`");
  });

  it("workbench.toggleTerminal stays unbound (unchanged by CS-26)", () => {
    expect(DEFAULT_KEYBINDINGS.some((k) => k.command === "workbench.toggleTerminal")).toBe(false);
  });
});
