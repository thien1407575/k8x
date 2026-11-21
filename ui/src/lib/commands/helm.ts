/**
 * CS-33 slice 33-3a — the three Helm commands (design §5, ui-ux.md §5). They
 * are user-only: `agentAllowed: false` (a Helm rollback / uninstall is never
 * agent-reachable — DECISIONS #34), no args (never a release / context /
 * cluster / revision), and no default keybinding. They act on the window's own
 * pinned cluster; the `:` forms are display strings for the palette, not a
 * route. Registered FIRST in `registry.ts` (indices 0-2).
 */
import { EMPTY_ARGS } from "./schema";
import type { CommandDescriptor } from "./registry";

export const HELM_COMMAND_IDS = ["helm.releases.open", "helm.release.rollback", "helm.release.uninstall"] as const;

export const HELM_COMMANDS: readonly CommandDescriptor[] = [
  {
    id: "helm.releases.open",
    title: "Open Helm Releases",
    category: "Helm",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":helm",
  },
  {
    id: "helm.release.rollback",
    title: "Rollback Helm Release",
    category: "Helm",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":helm rollback",
  },
  {
    id: "helm.release.uninstall",
    title: "Uninstall Helm Release",
    category: "Helm",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":helm uninstall",
  },
];
