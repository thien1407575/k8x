/**
 * CS-33 slice 33-3c - the `yaml.applyDocuments` command (design section 3,
 * ui-ux.md). Mutating but user-only (`agentAllowed: false`), no args (so no
 * text, cluster or namespace can be passed), no keybinding, no deep link. It
 * only opens the editor of the window's own pinned cluster; applying needs the
 * dry-run ticket. Registered right after `topology.open` in `registry.ts`
 * (index 4).
 */
import { EMPTY_ARGS } from "./schema";
import type { CommandDescriptor } from "./registry";

export const APPLY_DOCUMENTS_COMMAND_IDS = ["yaml.applyDocuments"] as const;

export const APPLY_DOCUMENTS_COMMANDS: readonly CommandDescriptor[] = [
  {
    id: "yaml.applyDocuments",
    title: "Apply Documents",
    category: "YAML",
    when: "clusterConnected",
    mutating: true,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: "kubectl apply -f -",
  },
];
