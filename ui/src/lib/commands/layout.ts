/**
 * CS-31 (design §5, tasks.md OQ-24) — the seven layout commands. They are
 * user-only workbench actions: `agentAllowed: false` (an agent never moves
 * tabs between windows or rewrites the saved layout — DECISIONS #34), none
 * mutating, no args (never a cluster/context/label), and no default keybinding
 * (OQ-7). They act on the window's own shell state / bound cluster; the `:`
 * forms below are display strings for the palette, not a route. Registered
 * LAST in `registry.ts` (`COMMAND_IDS` / `COMMANDS`).
 */
import { EMPTY_ARGS } from "./schema";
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

export const LAYOUT_COMMANDS: readonly CommandDescriptor[] = [
  {
    id: "workbench.popOut",
    title: "Pop Out Tab",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":popout",
  },
  {
    id: "workbench.redock",
    title: "Re-dock Tab",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":redock",
  },
  {
    id: "workbench.splitRight",
    title: "Split Right",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":split right",
  },
  {
    id: "workbench.splitDown",
    title: "Split Down",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":split down",
  },
  {
    id: "workbench.unsplit",
    title: "Unsplit",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":unsplit",
  },
  {
    id: "workbench.reloadLayout",
    title: "Reload Layout",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":layout reload",
  },
  {
    id: "workbench.resetLayout",
    title: "Reset Layout",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":layout reset",
  },
];
