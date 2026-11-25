/**
 * CS-37 slice 37-3a - the `cluster.toggleSafe` and `settings.openClusters`
 * commands (design D-8, ui-ux section 2(b)/(e)). Both are user-only
 * (`agentAllowed: false`): an agent can never clear the safe flag. No args, so
 * no cluster name can be passed - they act on the window's own cluster.
 * Registered right after `yaml.applyDocuments` in `registry.ts` (index 5).
 */
import { EMPTY_ARGS } from "./schema";
import type { CommandDescriptor } from "./registry";

export const SAFE_CLUSTER_COMMAND_IDS = ["cluster.toggleSafe", "settings.openClusters"] as const;

export const SAFE_CLUSTER_COMMANDS: readonly CommandDescriptor[] = [
  {
    id: "cluster.toggleSafe",
    title: "Toggle Safe Cluster",
    category: "Workbench",
    when: "clusterConnected",
    mutating: false, // writes a setting, never the cluster (registry pins the cluster-mutating set)
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
  {
    id: "settings.openClusters",
    title: "Open Settings: Clusters",
    category: "Workbench",
    when: "",
    mutating: false,
    agentAllowed: false,
    args: EMPTY_ARGS,
    cliEquivalent: null,
  },
];
