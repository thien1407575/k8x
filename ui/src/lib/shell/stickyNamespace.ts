/**
 * CS-27 (R-27-a) — the window's sticky "current namespace": the namespace of
 * the most recently active NAMESPACED list tab (`workloads`, or `resources`
 * whose gvr is namespaced) of the window's bound cluster, across all zones.
 * `"*"` (all namespaces) is a valid value. Cluster-scoped list tabs and
 * non-list tabs (inspector, logs, terminal, settings, ...) never change it.
 * Pure: no React, no IPC.
 *
 * STUB — the implementer replaces the body (see openspec/changes/cs-27-ns-sticky-breadcrumb/design.md).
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
  void state;
  void windowClusterId;
  void isNamespaced;
  return null;
}
