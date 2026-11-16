/**
 * CS-21-1 sidebar model (openspec/changes/cs-21-nav-inspector/design.md
 * section 21-1). Pure: no React, no IPC. STUB - the implementer fills the
 * bodies; signatures and exported types are frozen by `tree.test.ts`.
 *
 * `buildNavTree(index)` - FreeLens-style groups (layout pattern only), in this
 * order, each present only when it has at least one item. An item exists when
 * the cluster serves the kind: a listable entry in `index.entries` matched by
 * group + resource (version-agnostic); the item `target.gvr` is that entry's
 * `key`.
 *   cluster   "Cluster"          Nodes, Namespaces, Events
 *   workloads "Workloads"        Pods (target `pods`), Deployments, DaemonSets,
 *                                StatefulSets, ReplicaSets, Jobs, CronJobs
 *   config    "Config"           ConfigMaps, Secrets, ResourceQuotas,
 *                                LimitRanges, HorizontalPodAutoscalers,
 *                                PodDisruptionBudgets, PriorityClasses,
 *                                RuntimeClasses, Leases,
 *                                MutatingWebhookConfigurations,
 *                                ValidatingWebhookConfigurations
 *   network   "Network"          Services, Endpoints, EndpointSlices,
 *                                Ingresses, IngressClasses, NetworkPolicies
 *   storage   "Storage"          PersistentVolumeClaims, PersistentVolumes,
 *                                StorageClasses
 *   access    "Access Control"   ServiceAccounts, ClusterRoles, Roles,
 *                                ClusterRoleBindings, RoleBindings
 *   custom    "Custom Resources" `items` = [Definitions] when
 *                                `apiextensions.k8s.io/customresourcedefinitions`
 *                                is served; `groups` = one NavGroup per
 *                                NON-built-in API group (`!entry.builtIn`), id
 *                                `crd:<group>`, label = the group, sorted by
 *                                group asc; its items sorted by `entry.label`
 *                                asc (ambiguous kinds keep `Kind (group)`).
 * Item order inside a group = the list above. Item label = the plural title
 * above (static, NOT the cluster's Kind string), except custom-resource items.
 * Built-in kinds outside this table are not in the sidebar (the palette still
 * reaches them). `index === null` returns `[]`.
 * Item `id` = `target.gvr`, or `"pods"` for the Pods item (stable, unique).
 */
import type { KindIndex } from "../discovery/kinds";
import type { PaletteRequest } from "../commands/palette";

export type NavTarget = { type: "pods" } | { type: "resource"; gvr: string };

export type NavItem = {
  id: string;
  label: string;
  target: NavTarget;
  namespaced: boolean;
};

export type NavGroup = {
  id: string;
  label: string;
  items: NavItem[];
  /** Nested groups (only `custom`: one per API group). */
  groups: NavGroup[];
};

export function buildNavTree(_index: KindIndex | null): NavGroup[] {
  void [_index];
  throw new Error("CS-21-1 stub: buildNavTree not implemented");
}

/**
 * Registry request for clicking `item` (dispatched with source `menu`):
 * - pods: `view.showWorkloads {namespace}`;
 * - other namespaced: `view.showResource {gvr, namespace}`;
 * - cluster-scoped (`namespaced: false`): `view.showResource {gvr}` with NO
 *   `namespace` key.
 * `namespace` = the window's current namespace (`"*"` = all). Never carries a
 * cluster argument (DECISIONS #34).
 */
export function navRequest(_item: NavItem, _namespace: string): PaletteRequest {
  void [_item, _namespace];
  throw new Error("CS-21-1 stub: navRequest not implemented");
}

/** Id of the item that represents `activity` (a pods tab: `"pods"`; a
 *  `resources` tab: its gvr target), or `null` for any other kind/null. */
export function activeNavId(_activity: { kind: string; target: string } | null): string | null {
  void [_activity];
  throw new Error("CS-21-1 stub: activeNavId not implemented");
}
