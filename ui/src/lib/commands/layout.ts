/**
 * CS-31 (31-3 red stub) — the seven layout commands (design.md §5). The
 * implementer fills `LAYOUT_COMMANDS` with one descriptor per id (all
 * `agentAllowed` false, none mutating, no args, no default keybinding) and
 * registers them LAST in `registry.ts` (`COMMAND_IDS` / `COMMANDS`).
 */
import type { CommandDescriptor } from "./registry";

export const LAYOUT_COMMAND_IDS = [
  "workbench.popOut",
  "workbench.redock",
  "workbench.splitRight",
  "workbench.splitDown",
  "workbench.unsplit",
  "workbench.reloadLayout",
  "workbench.resetLayout",
] as const;

export const LAYOUT_COMMANDS: readonly CommandDescriptor[] = [];
