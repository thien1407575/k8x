/**
 * CS-43 namespace scope model (openspec/changes/cs-43-namespace-scope/design.md
 * §2). Pure: no React, no IPC. The exported names and signatures are frozen by
 * `namespaceScope.test.ts`.
 */
import { ALL_NAMESPACES, type Activity } from "./activity";
import type { ShellState } from "./shellStore";
import { routeToFilter, toRouteQuery } from "../filter/route";

export type ScopeControl =
  | {
      enabled: true;
      /** `All namespaces`, the namespace name, or `Namespaces (n)` for a subset. */
      label: string;
      /** The tab the control retargets in place. */
      targetId: string;
    }
  | {
      enabled: false;
      /** Text on the disabled control (`n/a · cluster-scoped` or the current scope). */
      label: string;
      /** Why it is disabled; shown as tooltip + visible text. */
      reason: string;
    };

export type ListHeader = {
  /** Kind label, e.g. `Deployments`. */
  title: string;
  /** `all namespaces`, the namespace, or `cluster-scoped`. */
  scope: string;
  /** Number of rows actually shown. */
  count: number;
};

const OBJ_PREFIX = "obj/";
const NO_CLUSTER_REASON = "Connect to a cluster first";
const NO_LIST_REASON = "Open a namespaced list to set the namespace scope";

function isNamespacedList(activity: Activity, isNamespaced: (gvr: string) => boolean): boolean {
  if (activity.kind === "workloads") return true;
  return activity.kind === "resources" && isNamespaced(activity.target);
}

function focusedActivity(state: ShellState): Activity | null {
  const id = state.zones[state.focusedZone].active;
  return id === null ? null : (state.activities[id] ?? null);
}

/** gvr of an `obj/<gvr>@<name>` inspector target, else `null`. */
function objGvr(target: string): string | null {
  if (!target.startsWith(OBJ_PREFIX)) return null;
  const at = target.indexOf("@");
  return at > OBJ_PREFIX.length ? target.slice(OBJ_PREFIX.length, at) : null;
}

function scopeLabel(namespace: string): string {
  return namespace === ALL_NAMESPACES ? "All namespaces" : namespace;
}

/**
 * What the title-bar scope control shows for the focused tab.
 * @param isNamespaced whether a gvr key is a namespaced kind (unknown → false).
 * @param kindLabelOf plural display label of a gvr (`Nodes`).
 */
export function scopeControlState(
  state: ShellState,
  windowClusterId: string | null,
  isNamespaced: (gvr: string) => boolean,
  kindLabelOf: (gvr: string) => string,
): ScopeControl {
  if (windowClusterId === null) {
    return { enabled: false, label: "n/a", reason: NO_CLUSTER_REASON };
  }
  const focused = focusedActivity(state);
  if (focused !== null && focused.clusterId === windowClusterId) {
    let clusterScopedGvr: string | null = null;
    if (focused.kind === "resources" && !isNamespaced(focused.target)) clusterScopedGvr = focused.target;
    if (focused.kind === "inspector") {
      const gvr = objGvr(focused.target);
      if (gvr !== null && !isNamespaced(gvr)) clusterScopedGvr = gvr;
    }
    if (clusterScopedGvr !== null) {
      return {
        enabled: false,
        label: "n/a · cluster-scoped",
        reason: `${kindLabelOf(clusterScopedGvr)} are cluster-scoped, so the namespace scope does not apply.`,
      };
    }
  }
  const tab = scopeTabOf(state, windowClusterId, isNamespaced);
  if (tab === null) return { enabled: false, label: "n/a", reason: NO_LIST_REASON };
  return { enabled: true, label: scopeLabel(tab.namespace), targetId: tab.id };
}

/** The namespaced list tab the control would retarget (focused one, else the sticky one). */
export function scopeTabOf(
  state: ShellState,
  windowClusterId: string | null,
  isNamespaced: (gvr: string) => boolean,
): Activity | null {
  if (windowClusterId === null) return null;
  const focused = focusedActivity(state);
  if (focused !== null && focused.clusterId === windowClusterId && isNamespacedList(focused, isNamespaced)) {
    return focused;
  }
  // Same walk as `stickyNamespace`: recency is least-recent first.
  for (let i = state.recency.length - 1; i >= 0; i -= 1) {
    const activity = state.activities[state.recency[i]];
    if (activity === undefined || activity.clusterId !== windowClusterId) continue;
    if (isNamespacedList(activity, isNamespaced)) return activity;
  }
  return null;
}

/** All names when `query` is blank; else case-insensitive substring, input order kept. */
export function filterNamespaces(names: readonly string[], query: string): string[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [...names];
  return names.filter((name) => name.toLowerCase().includes(needle));
}

/** List header model: the count is the number of rows shown, the scope the tab's pin. */
export function listHeader(input: {
  kindLabel: string;
  namespaced: boolean;
  namespace: string;
  rowCount: number;
}): ListHeader {
  let scope: string;
  if (!input.namespaced) scope = "cluster-scoped";
  else scope = input.namespace === ALL_NAMESPACES ? "all namespaces" : input.namespace;
  return { title: input.kindLabel, scope, count: input.rowCount };
}

/** `route` without its `ns=` scope (selectors, sort, output, terms kept); `""` when nothing is left. */
export function rescopedRoute(route: string | undefined): string {
  if (route === undefined || route === "") return "";
  const decoded = routeToFilter(route);
  if (!decoded.ok) return "";
  return toRouteQuery({ ...decoded.ast, scope: null });
}
