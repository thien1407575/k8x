/**
 * CS-27 (R-27-a) — the window's sticky "current namespace": the namespace of
 * the most recently active NAMESPACED list tab (`workloads`, or `resources`
 * whose gvr is namespaced) of the window's bound cluster, across all zones.
 * `"*"` (all namespaces) is a valid value. Cluster-scoped list tabs and
 * non-list tabs (inspector, logs, terminal, settings, ...) never change it.
 * Pure: no React, no IPC.
 * openspec/changes/cs-27-ns-sticky-breadcrumb/design.md §Interfaces.
 */
import type { ShellState } from "./shellStore";

/**
 * @param isNamespaced whether a gvr key (e.g. `apps/v1/deployments`) is a
 *   namespaced kind; unknown gvr must answer `false` (ignored).
 * @returns the sticky namespace, or `null` when no namespaced list tab of
 *   `windowClusterId` exists (caller then falls back to `defaultNamespace`).
 */
export function stickyNamespace(
  state: ShellState,
  windowClusterId: string | null,
  isNamespaced: (gvr: string) => boolean,
): string | null {
  if (windowClusterId === null) return null;
  // Recency is least-recent first: walk it backwards and take the FIRST
  // candidate — the most recently focused namespaced list tab of the bound
  // cluster, whatever zone it lives in. Non-candidates never stop the walk.
  for (let i = state.recency.length - 1; i >= 0; i -= 1) {
    const activity = state.activities[state.recency[i]];
    if (activity === undefined || activity.clusterId !== windowClusterId) continue;
    if (activity.kind === "workloads") return activity.namespace;
    if (activity.kind === "resources" && isNamespaced(activity.target)) return activity.namespace;
  }
  return null;
}
