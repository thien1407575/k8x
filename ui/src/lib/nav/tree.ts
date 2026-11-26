/**
 * CS-21-1 sidebar model (openspec/changes/cs-21-nav-inspector/design.md
 * section 21-1). Pure: no React, no IPC. Signatures and exported types are
 * frozen by `tree.test.ts`.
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

/** One built-in sidebar slot: matched by group + resource (version-agnostic)
 *  against the preferred + listable `index.entries`. `label` is the static
 *  plural title (never the cluster's Kind string). */
type KindSlot = { group: string; resource: string; label: string };

const GROUP_SLOTS: readonly { id: string; label: string; slots: readonly KindSlot[] }[] = [
  {
    id: "cluster",
    label: "Cluster",
    slots: [
      { group: "", resource: "nodes", label: "Nodes" },
      { group: "", resource: "namespaces", label: "Namespaces" },
      { group: "", resource: "events", label: "Events" },
    ],
  },
  {
    id: "workloads",
    label: "Workloads",
    slots: [
      { group: "", resource: "pods", label: "Pods" },
      { group: "apps", resource: "deployments", label: "Deployments" },
      { group: "apps", resource: "daemonsets", label: "DaemonSets" },
      { group: "apps", resource: "statefulsets", label: "StatefulSets" },
      { group: "apps", resource: "replicasets", label: "ReplicaSets" },
      { group: "batch", resource: "jobs", label: "Jobs" },
      { group: "batch", resource: "cronjobs", label: "CronJobs" },
    ],
  },
  {
    id: "config",
    label: "Config",
    slots: [
      { group: "", resource: "configmaps", label: "ConfigMaps" },
      { group: "", resource: "secrets", label: "Secrets" },
      { group: "", resource: "resourcequotas", label: "ResourceQuotas" },
      { group: "", resource: "limitranges", label: "LimitRanges" },
      { group: "autoscaling", resource: "horizontalpodautoscalers", label: "HorizontalPodAutoscalers" },
      { group: "policy", resource: "poddisruptionbudgets", label: "PodDisruptionBudgets" },
      { group: "scheduling.k8s.io", resource: "priorityclasses", label: "PriorityClasses" },
      { group: "node.k8s.io", resource: "runtimeclasses", label: "RuntimeClasses" },
      { group: "coordination.k8s.io", resource: "leases", label: "Leases" },
      { group: "admissionregistration.k8s.io", resource: "mutatingwebhookconfigurations", label: "MutatingWebhookConfigurations" },
      { group: "admissionregistration.k8s.io", resource: "validatingwebhookconfigurations", label: "ValidatingWebhookConfigurations" },
    ],
  },
  {
    id: "network",
    label: "Network",
    slots: [
      { group: "", resource: "services", label: "Services" },
      { group: "", resource: "endpoints", label: "Endpoints" },
      { group: "discovery.k8s.io", resource: "endpointslices", label: "EndpointSlices" },
      { group: "networking.k8s.io", resource: "ingresses", label: "Ingresses" },
      { group: "networking.k8s.io", resource: "ingressclasses", label: "IngressClasses" },
      { group: "networking.k8s.io", resource: "networkpolicies", label: "NetworkPolicies" },
    ],
  },
  {
    id: "storage",
    label: "Storage",
    slots: [
      { group: "", resource: "persistentvolumeclaims", label: "PersistentVolumeClaims" },
      { group: "", resource: "persistentvolumes", label: "PersistentVolumes" },
      { group: "storage.k8s.io", resource: "storageclasses", label: "StorageClasses" },
    ],
  },
  {
    id: "access",
    label: "Access Control",
    slots: [
      { group: "", resource: "serviceaccounts", label: "ServiceAccounts" },
      { group: "rbac.authorization.k8s.io", resource: "clusterroles", label: "ClusterRoles" },
      { group: "rbac.authorization.k8s.io", resource: "roles", label: "Roles" },
      { group: "rbac.authorization.k8s.io", resource: "clusterrolebindings", label: "ClusterRoleBindings" },
      { group: "rbac.authorization.k8s.io", resource: "rolebindings", label: "RoleBindings" },
    ],
  },
];

const CRD_GROUP = "apiextensions.k8s.io";
const CRD_RESOURCE = "customresourcedefinitions";

export function buildNavTree(index: KindIndex | null): NavGroup[] {
  if (index === null) return [];
  const find = (group: string, resource: string) =>
    index.entries.find((e) => e.info.group === group && e.info.resource === resource);

  const tree: NavGroup[] = [];
  for (const g of GROUP_SLOTS) {
    const items: NavItem[] = [];
    for (const slot of g.slots) {
      const entry = find(slot.group, slot.resource);
      if (entry === undefined) continue; // only kinds the server serves
      const pods = slot.group === "" && slot.resource === "pods";
      items.push({
        id: pods ? "pods" : entry.key,
        label: slot.label,
        target: pods ? { type: "pods" } : { type: "resource", gvr: entry.key },
        namespaced: entry.info.namespaced,
      });
    }
    if (items.length > 0) tree.push({ id: g.id, label: g.label, items, groups: [] });
  }

  // Custom Resources: Definitions (when served) + one nested group per
  // NON-built-in API group, sorted by group asc; items by entry.label asc.
  const crd = find(CRD_GROUP, CRD_RESOURCE);
  const byGroup = new Map<string, NavItem[]>();
  for (const entry of index.entries) {
    if (entry.builtIn) continue;
    const items = byGroup.get(entry.info.group) ?? [];
    items.push({
      id: entry.key,
      label: entry.label,
      target: { type: "resource", gvr: entry.key },
      namespaced: entry.info.namespaced,
    });
    byGroup.set(entry.info.group, items);
  }
  const groups: NavGroup[] = [...byGroup.keys()]
    .sort()
    .map((group) => ({
      id: `crd:${group}`,
      label: group,
      items: (byGroup.get(group) ?? []).sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0)),
      groups: [],
    }));
  const customItems: NavItem[] =
    crd === undefined
      ? []
      : [
          {
            id: crd.key,
            label: "Definitions",
            target: { type: "resource", gvr: crd.key },
            namespaced: crd.info.namespaced,
          },
        ];
  if (customItems.length > 0 || groups.length > 0) {
    tree.push({ id: "custom", label: "Custom Resources", items: customItems, groups });
  }
  return tree;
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
export function navRequest(item: NavItem, namespace: string): PaletteRequest {
  if (item.target.type === "pods") {
    return { id: "view.showWorkloads", args: { namespace } };
  }
  // Cluster-scoped kinds carry NO namespace key; never a cluster argument
  // (DECISIONS #34 — the window's pinned cluster is the only cluster).
  if (!item.namespaced) {
    return { id: "view.showResource", args: { gvr: item.target.gvr } };
  }
  return { id: "view.showResource", args: { gvr: item.target.gvr, namespace } };
}

/** Id of the item that represents `activity` (a pods tab: `"pods"`; a
 *  `resources` tab: its gvr target), or `null` for any other kind/null. */
export function activeNavId(activity: { kind: string; target: string } | null): string | null {
  if (activity === null) return null;
  if (activity.kind === "workloads") return "pods";
  if (activity.kind === "resources") return activity.target;
  return null;
}

// ---- CS-26-1: sidebar group lookup (additive) ------------------------------
// openspec/changes/cs-26-kind-colors/design.md R-26-1. The tab colour of a
// resource = the sidebar group it sits in; this is the ONE lookup (kindMeta
// and the Settings "Tab colors" section use it, never a copy of the table).

/** The 7 sidebar group ids, sidebar order (= `buildNavTree` order). */
export const NAV_GROUP_IDS = ["cluster", "workloads", "config", "network", "storage", "access", "custom"] as const;
export type NavGroupId = (typeof NAV_GROUP_IDS)[number];

/** Group header labels (same text as the sidebar headers). */
export const NAV_GROUP_LABELS: Readonly<Record<NavGroupId, string>> = {
  cluster: "Cluster",
  workloads: "Workloads",
  config: "Config",
  network: "Network",
  storage: "Storage",
  access: "Access Control",
  custom: "Custom Resources",
};

/**
 * Sidebar group of an API `group` + plural `resource` (version-agnostic):
 * - a kind in the built-in table above -> its group;
 * - `apiextensions.k8s.io/customresourcedefinitions` -> `custom`;
 * - any other kind whose API group contains a dot -> `custom` (CRD groups
 *   always contain a dot; built-in `*.k8s.io` kinds outside the table, e.g.
 *   CSRs, also land here - accepted, design.md OQ-26-7);
 * - otherwise (core `""` or a dotless built-in group such as `apps`, `batch`,
 *   `autoscaling`, `policy`, outside the table) -> `null` (neutral).
 *
 * Reads the SAME `GROUP_SLOTS` table `buildNavTree` uses (R-26-1: one lookup,
 * no second copy); version-agnostic like the sidebar itself.
 */
export function navGroupOf(group: string, resource: string): NavGroupId | null {
  for (const g of GROUP_SLOTS) {
    if (g.slots.some((slot) => slot.group === group && slot.resource === resource)) {
      return g.id as NavGroupId;
    }
  }
  if (group === CRD_GROUP && resource === CRD_RESOURCE) return "custom";
  if (group.includes(".")) return "custom";
  return null;
}

/**
 * CS-44: static sidebar label of a built-in resource (`deployments` -> `Deployments`), or
 * `null` when no slot has that resource. Keyed by resource only (the sidebar has the same
 * limit); reads the SAME `GROUP_SLOTS` table, never a second copy.
 */
export function staticKindLabel(resource: string): string | null {
  for (const g of GROUP_SLOTS) {
    const slot = g.slots.find((s) => s.resource === resource);
    if (slot !== undefined) return slot.label;
  }
  return null;
}
