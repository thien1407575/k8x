/**
 * CS-23-4 stub (planner). The implementer replaces the body; the exported
 * signature is frozen by design.md section 23-4. See clusterSwitch.test.ts.
 */
import type { ClusterSwitchPolicy } from "../bindings";

export type { ClusterSwitchPolicy };
export type SwitchDecision =
  | { kind: "connectInPlace" }
  | { kind: "noop" }
  | { kind: "openOrFocusWindow"; cluster: string }
  | { kind: "rebindInPlace"; staleFrom: string };

export function decideClusterSwitch(
  policy: ClusterSwitchPolicy,
  boundCluster: string | null,
  target: string,
): SwitchDecision {
  void [policy, boundCluster, target];
  throw new Error("CS-23-4: decideClusterSwitch not implemented");
}
