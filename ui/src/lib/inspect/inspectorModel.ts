/**
 * CS-46 — per-kind Inspector model (FROZEN interface, openspec/changes/
 * cs-46-inspector-frame/design.md §2). Exported names and signatures are frozen.
 *
 * Pure data, no callbacks, no React: the host binds `ModelAction.id` to its
 * handlers. Name and namespace come from the activity target, never from
 * cluster text.
 */
import type { IconName } from "../../components/icons/Icon";

export type InspectorTabId = "overview" | "topology" | "yaml" | "events" | "related";

export type BadgeTone = "ok" | "warn" | "err" | "info" | "muted";

export type ModelBadge = { tone: BadgeTone; text: string };

/** One icon-only action (DECISIONS #57). `id` is the binding key for the host. */
export type ModelAction = {
  id: string;
  icon: IconName;
  label: string;
};

/** Overflow-menu entry. Destructive entries live here and nowhere else. */
export type ModelMenuItem = { id: string; label: string; destructive?: boolean };

/** What the host can actually do for this object right now (capability, not kind alone). */
export type InspectorCaps = {
  topology: boolean;
  logs: boolean;
  shell: boolean;
  portForward: boolean;
  scale: boolean;
  restart: boolean;
};

export type InspectorModelInput = {
  /** `<group>/<version>/<resource>` or `<version>/<resource>`, e.g. `apps/v1/deployments`. */
  gvr: string;
  namespace: string | null;
  name: string;
  caps: InspectorCaps;
  /** Health badge computed by the caller (Pod now; CS-47/CS-48 for the rest). */
  badge?: ModelBadge | null;
  /** Node only (CS-48): `spec.unschedulable`. `null`/absent = unknown, treated as schedulable. */
  unschedulable?: boolean | null;
};

export type InspectorModel = {
  /** Singular display kind, e.g. `Deployment`. Derived from the gvr. */
  kind: string;
  /** Eyebrow text: `<kind>` or `<kind> · <namespace>`. */
  eyebrow: string;
  name: string;
  badge: ModelBadge | null;
  /** Icon row, in display order. Contains `refresh` and `copy-name` once each. */
  actions: readonly ModelAction[];
  /** Overflow menu; the only home of destructive items. */
  menu: readonly ModelMenuItem[];
  /** The ONE navigation level, in display order. Always starts with `overview`. */
  tabs: readonly InspectorTabId[];
};

/** Resource segment -> singular display kind. Unknown resources fall back to `capitalise(segment)`. */
const KIND_BY_RESOURCE: Readonly<Record<string, string>> = {
  pods: "Pod",
  events: "Event",
  nodes: "Node",
  namespaces: "Namespace",
  services: "Service",
  endpoints: "Endpoints",
  endpointslices: "EndpointSlice",
  configmaps: "ConfigMap",
  secrets: "Secret",
  persistentvolumes: "PersistentVolume",
  persistentvolumeclaims: "PersistentVolumeClaim",
  serviceaccounts: "ServiceAccount",
  deployments: "Deployment",
  statefulsets: "StatefulSet",
  daemonsets: "DaemonSet",
  replicasets: "ReplicaSet",
  jobs: "Job",
  cronjobs: "CronJob",
  ingresses: "Ingress",
  networkpolicies: "NetworkPolicy",
  roles: "Role",
  rolebindings: "RoleBinding",
  clusterroles: "ClusterRole",
  clusterrolebindings: "ClusterRoleBinding",
  storageclasses: "StorageClass",
  horizontalpodautoscalers: "HorizontalPodAutoscaler",
  customresourcedefinitions: "CustomResourceDefinition",
};

const LOG_RESOURCES: ReadonlySet<string> = new Set([
  "pods",
  "deployments",
  "statefulsets",
  "daemonsets",
  "replicasets",
  "jobs",
]);
const SCALE_RESOURCES: ReadonlySet<string> = new Set(["deployments", "statefulsets", "replicasets"]);
const RESTART_RESOURCES: ReadonlySet<string> = new Set(["deployments", "statefulsets", "daemonsets"]);
const PORT_FORWARD_RESOURCES: ReadonlySet<string> = new Set(["pods", "services"]);
/** Read-only kinds: no write action and no delete. */
const READ_ONLY_RESOURCES: ReadonlySet<string> = new Set(["events"]);

function resourceOf(gvr: string): string {
  const parts = gvr.split("/");
  return parts[parts.length - 1] ?? "";
}

function kindOf(resource: string): string {
  const known = KIND_BY_RESOURCE[resource];
  if (known !== undefined) return known;
  return resource.length === 0 ? "Object" : resource.charAt(0).toUpperCase() + resource.slice(1);
}

function tabsOf(resource: string, caps: InspectorCaps): InspectorTabId[] {
  if (READ_ONLY_RESOURCES.has(resource)) return ["overview", "yaml"];
  const tabs: InspectorTabId[] = ["overview"];
  if (caps.topology) tabs.push("topology");
  tabs.push("yaml", "events", "related");
  return tabs;
}

function actionsOf(resource: string, caps: InspectorCaps, unschedulable: boolean | null | undefined): ModelAction[] {
  const readOnly = READ_ONLY_RESOURCES.has(resource);
  const actions: ModelAction[] = [{ id: "refresh", icon: "refresh", label: "Refresh" }];
  if (caps.logs && LOG_RESOURCES.has(resource)) actions.push({ id: "logs", icon: "logs", label: "Logs" });
  if (caps.shell && resource === "pods") actions.push({ id: "shell", icon: "shell", label: "Shell" });
  if (caps.portForward && PORT_FORWARD_RESOURCES.has(resource)) {
    actions.push({ id: "port-forward", icon: "port-forward", label: "Port forward" });
  }
  if (caps.scale && SCALE_RESOURCES.has(resource)) actions.push({ id: "scale", icon: "scale", label: "Scale" });
  if (caps.restart && RESTART_RESOURCES.has(resource)) {
    actions.push({ id: "restart", icon: "restart", label: "Restart" });
  }
  if (resource === "nodes") {
    actions.push(
      unschedulable === true
        ? { id: "uncordon", icon: "uncordon", label: "Uncordon" }
        : { id: "cordon", icon: "cordon", label: "Cordon" },
      { id: "drain", icon: "drain", label: "Drain" },
    );
  }
  if (resource === "namespaces") {
    actions.push({ id: "use-namespace", icon: "switch", label: "Use as namespace scope" });
  }
  if (!readOnly) actions.push({ id: "edit-yaml", icon: "edit", label: "Edit YAML" });
  actions.push({ id: "copy-name", icon: "copy", label: "Copy name" });
  return actions;
}

function menuOf(resource: string): ModelMenuItem[] {
  const menu: ModelMenuItem[] = [{ id: "copy-kubectl", label: "Copy kubectl command" }];
  if (!READ_ONLY_RESOURCES.has(resource)) menu.push({ id: "delete", label: "Delete", destructive: true });
  return menu;
}

export function inspectorModelOf(input: InspectorModelInput): InspectorModel {
  const resource = resourceOf(input.gvr);
  const kind = kindOf(resource);
  const ns = input.namespace;
  return {
    kind,
    eyebrow: ns === null || ns === "" ? kind : `${kind} · ${ns}`,
    name: input.name,
    badge: input.badge ?? null,
    actions: actionsOf(resource, input.caps, input.unschedulable),
    menu: menuOf(resource),
    tabs: tabsOf(resource, input.caps),
  };
}
