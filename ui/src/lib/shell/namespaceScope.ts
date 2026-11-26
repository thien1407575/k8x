/**
 * CS-43 namespace scope model (openspec/changes/cs-43-namespace-scope/design.md
 * §2). Pure: no React, no IPC. STUB — every function throws until slice 43-1;
 * the exported names and signatures are frozen by `namespaceScope.test.ts`.
 */
import type { Activity } from "./activity";
import type { ShellState } from "./shellStore";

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

const NOT_IMPLEMENTED = "CS-43: not implemented";

/**
 * What the title-bar scope control shows for the focused tab.
 * @param isNamespaced whether a gvr key is a namespaced kind (unknown → false).
 * @param kindLabelOf plural display label of a gvr (`Nodes`).
 */
export function scopeControlState(
  _state: ShellState,
  _windowClusterId: string | null,
  _isNamespaced: (gvr: string) => boolean,
  _kindLabelOf: (gvr: string) => string,
): ScopeControl {
  throw new Error(NOT_IMPLEMENTED);
}

/** The namespaced list tab the control would retarget (focused one, else the sticky one). */
export function scopeTabOf(
  _state: ShellState,
  _windowClusterId: string | null,
  _isNamespaced: (gvr: string) => boolean,
): Activity | null {
  throw new Error(NOT_IMPLEMENTED);
}

/** All names when `query` is blank; else case-insensitive substring, input order kept. */
export function filterNamespaces(_names: readonly string[], _query: string): string[] {
  throw new Error(NOT_IMPLEMENTED);
}

/** List header model: the count is the number of rows shown, the scope the tab's pin. */
export function listHeader(_input: {
  kindLabel: string;
  namespaced: boolean;
  namespace: string;
  rowCount: number;
}): ListHeader {
  throw new Error(NOT_IMPLEMENTED);
}

/** `route` without its `ns=` scope (selectors, sort, output, terms kept); `""` when nothing is left. */
export function rescopedRoute(_route: string | undefined): string {
  throw new Error(NOT_IMPLEMENTED);
}
