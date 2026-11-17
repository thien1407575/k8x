/**
 * CS-23-4 — pure decision for a "choose cluster X" request in a window
 * (design.md 23-4, feature B1-B5). Names compare exactly (no trim, no case
 * folding): a context name is an opaque id.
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
  if (boundCluster === null) return { kind: "connectInPlace" };
  if (boundCluster === target) return { kind: "noop" };
  if (policy === "newWindow") return { kind: "openOrFocusWindow", cluster: target };
  return { kind: "rebindInPlace", staleFrom: boundCluster };
}
