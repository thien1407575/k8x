/**
 * CS-16a acceptance — `?` cheat-sheet model (ui-shell §6.3, UXR-22;
 * openspec/changes/cs-16a-palette-registry/design.md §cheatsheet.ts).
 */
import { describe, expect, it } from "vitest";
import { K9S_MIGRATION_NOTES, LOGS_VIEW_KEYS, cheatSheet } from "./cheatsheet";
import { DEFAULT_KEYBINDINGS } from "./keybindings";
import { COMMANDS } from "./registry";

const BASE = {
  inputFocus: false,
  tableFocus: false,
  terminalFocus: false,
  editorFocus: false,
  paletteOpen: false,
  isMac: false,
  clusterConnected: true,
  hasTabs: true,
  activeActivityKind: "workloads",
  focusedActivityKind: "workloads",
};

const sheet = (ctx: Record<string, boolean | string>, isMac = false) =>
  cheatSheet({ commands: COMMANDS, keybindings: DEFAULT_KEYBINDINGS, ctx, isMac });

describe("cheatSheet", () => {
  it("lists global bindings in effect, then the k9s notes", () => {
    const s = sheet(BASE);
    expect(s.map((x) => x.heading)).toEqual(["Global", "Coming from k9s"]);
    expect(s[0].entries[0]).toEqual({ keys: "Ctrl+Shift+P", title: "Show Command Palette", commandId: "workbench.showPalette" });
    expect(s[0].entries.map((e) => e.keys)).toContain("Ctrl+Shift+N");
    expect(s[0].entries.map((e) => e.keys)).toContain("?");
    expect(s[0].entries.map((e) => e.keys)).toContain("Alt+←");
  });

  it("adds the Table section only when the grid had focus", () => {
    const s = sheet({ ...BASE, tableFocus: true });
    expect(s.map((x) => x.heading)).toEqual(["Global", "Table", "Coming from k9s"]);
    expect(s[1].entries.map((e) => [e.keys, e.title])).toEqual([
      ["/", "Filter Table"],
      ["Esc", "Clear Table Filter"],
      ["R", "Refresh"],
      ["Enter", "Open in Inspector"],
      ["D", "Describe"],
      ["L", "Show Logs"],
      ["S", "Shell"], // evolved by cs-10b (ruling): resource.shell
      ["Shift+F", "Port Forward"], // evolved by cs-11 (planner edit): resource.portForward
      ["Y", "Edit YAML"], // evolved by cs-09 (planner edit): resource.editYaml
    ]);
  });

  it("drops global bindings whose command when-clause is false", () => {
    const s = sheet({ ...BASE, clusterConnected: false });
    expect(s[0].entries.map((e) => e.commandId)).not.toContain("workbench.switchNamespace");
    expect(s[0].entries.map((e) => e.commandId)).toContain("workbench.switchContext");
  });

  it("adds logs-view keys when a logs tab is focused", () => {
    const s = sheet({ ...BASE, focusedActivityKind: "logs" });
    const logs = s.find((x) => x.heading === "Logs view");
    expect(logs?.entries).toEqual(LOGS_VIEW_KEYS.map((k) => ({ keys: k.keys, title: k.title, commandId: null })));
  });

  it("always carries the k9s migration note about Ctrl+K and Ctrl+D", () => {
    const notes = sheet(BASE).find((x) => x.heading === "Coming from k9s");
    expect(notes?.entries).toEqual(K9S_MIGRATION_NOTES.map((n) => ({ keys: "", title: n, commandId: null })));
    expect(K9S_MIGRATION_NOTES.join(" ")).toContain("Ctrl+K");
    expect(K9S_MIGRATION_NOTES.join(" ")).toContain("Ctrl+D");
  });

  it("formats keys per platform", () => {
    expect(sheet(BASE, true)[0].entries[0].keys).toBe("Cmd+Shift+P");
  });
});
