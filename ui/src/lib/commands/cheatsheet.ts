/**
 * `?` cheat-sheet model — context-sensitive (CS-16a, ui-shell §6.3, UXR-22).
 *
 * Lists only bindings in effect for the when-context captured at the moment
 * `?` was pressed (before the overlay took focus), plus the logs-view keys
 * of CS-15 when a logs tab is focused, plus the k9s migration notes (always).
 * Frozen contract: openspec/changes/cs-16a-palette-registry/design.md.
 */
import { formatChord, type Keybinding } from "./keybindings";
import type { CommandDescriptor, CommandId } from "./registry";
import { whenMatches, type WhenContext } from "./when";

export type CheatSheetEntry = { keys: string; title: string; commandId: CommandId | null };
export type CheatSheetSection = { heading: string; entries: CheatSheetEntry[] };

/** CS-15 logs-view keys (view-local; shown when `focusedActivityKind == 'logs'`). */
export const LOGS_VIEW_KEYS: readonly { keys: string; title: string }[] = [
  { keys: "/", title: "Search in logs" },
  { keys: "Enter", title: "Next match" },
  { keys: "Shift+Enter", title: "Previous match" },
  { keys: "Esc", title: "Clear search" },
  { keys: "End", title: "Jump to end and follow" },
];

/** Deliberate differences from k9s (ui-shell §6.3 migration note). */
export const K9S_MIGRATION_NOTES: readonly string[] = [
  "Ctrl+K does not kill a pod in k8x — it is not bound (k9s: kill).",
  "Ctrl+D does not delete — destructive actions always open a confirm dialog.",
  "Use : to jump (:po, :deploy, :ctx, :ns) from the command palette (Ctrl+Shift+P).",
];

export type CheatSheetInput = {
  commands: readonly CommandDescriptor[];
  keybindings: readonly Keybinding[];
  ctx: WhenContext;
  isMac: boolean;
};

/**
 * Sections, in order, empty sections omitted:
 *  1. `Global` — `handledBy: "global"` bindings whose binding `when` AND
 *     command `when` match `ctx`, in `keybindings` order;
 *  2. `Table` — `handledBy: "view"` bindings whose binding `when` matches
 *     `ctx` (i.e. `tableFocus`), in order;
 *  3. `Logs view` — `LOGS_VIEW_KEYS` when `ctx.focusedActivityKind === "logs"`
 *     (`commandId: null`);
 *  4. `Coming from k9s` — `K9S_MIGRATION_NOTES` as entries with `keys: ""`,
 *     `commandId: null`.
 * Entry: `keys` = `formatChord(binding.key, isMac)`, `title` = the
 * command's title, `commandId` = the command id.
 */
export function cheatSheet(input: CheatSheetInput): CheatSheetSection[] {
  const { commands, keybindings, ctx, isMac } = input;
  const byId = new Map<CommandId, CommandDescriptor>(commands.map((c) => [c.id, c]));
  const global: CheatSheetEntry[] = [];
  const table: CheatSheetEntry[] = [];
  for (const binding of keybindings) {
    const desc = byId.get(binding.command);
    if (desc === undefined) continue;
    if (!whenMatches(binding.when, ctx)) continue;
    const entry: CheatSheetEntry = {
      keys: formatChord(binding.key, isMac),
      title: desc.title,
      commandId: binding.command,
    };
    if (binding.handledBy === "global") {
      // Global rows must also satisfy the command's own when-clause.
      if (whenMatches(desc.when, ctx)) global.push(entry);
    } else {
      table.push(entry);
    }
  }
  const sections: CheatSheetSection[] = [];
  if (global.length > 0) sections.push({ heading: "Global", entries: global });
  if (table.length > 0) sections.push({ heading: "Table", entries: table });
  if (Object.hasOwn(ctx, "focusedActivityKind") && ctx.focusedActivityKind === "logs") {
    sections.push({
      heading: "Logs view",
      entries: LOGS_VIEW_KEYS.map((k) => ({ keys: k.keys, title: k.title, commandId: null })),
    });
  }
  sections.push({
    heading: "Coming from k9s",
    entries: K9S_MIGRATION_NOTES.map((n) => ({ keys: "", title: n, commandId: null })),
  });
  return sections;
}
