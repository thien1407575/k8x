/**
 * CS-33 slice 33-3b - the `topology.open` command (design section 5, ui-ux.md
 * section 5). User-only (`agentAllowed: false`), no args (never a namespace,
 * kind, name or cluster), read-only, no keybinding, no deep link. It acts on
 * the window's own pinned cluster. Registered right after the Helm commands in
 * `registry.ts` (index 3).
 */
import { EMPTY_ARGS } from "./schema";
import type { CommandDescriptor } from "./registry";

export const TOPOLOGY_COMMAND_IDS = ["topology.open"] as const;

export const TOPOLOGY_COMMANDS: readonly CommandDescriptor[] = [
  {
    id: "topology.open",
    title: "Open Topology",
    category: "Topology",
    when: "clusterConnected",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: ":topology",
  },
];
