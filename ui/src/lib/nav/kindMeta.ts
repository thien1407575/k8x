/**
 * CS-26 kind metadata (openspec/changes/cs-26-kind-colors/design.md section
 * "Frozen interfaces", rulings R-26-1/R-26-2). Pure: no React, no IPC.
 * Signatures frozen by `kindMeta.test.ts`.
 *
 * Colour = the sidebar group of the kind (7 groups, `navGroupOf` in
 * `tree.ts` - never a second copy of the table); the short label is per kind.
 */
import type { ActivityKind } from "../shell/activity";
import { navGroupOf, type NavGroupId } from "./tree";

/** Max length of a short kind label, ellipsis included. */
export const SHORT_KIND_MAX = 8;
/** Neutral colour token: tool tabs and kinds outside every sidebar group. */
export const NEUTRAL_COLOR_VAR = "--color-group-neutral";

export type GroupColorVar = `--color-group-${NavGroupId}`;

export type KindMeta = {
  /** Sidebar group (= colour), `null` = neutral (tool tab / unknown kind). */
  group: NavGroupId | null;
  /** `--color-group-<group>`, or `NEUTRAL_COLOR_VAR` when `group` is null. */
  colorVar: GroupColorVar | typeof NEUTRAL_COLOR_VAR;
  /** Short kind label for the tab (kubectl short name or truncated), lowercase, <= SHORT_KIND_MAX chars. */
  short: string;
  /** Full plural title, e.g. `Deployments`. */
  label: string;
};

/** CSS custom property of a group colour. */
export function groupColorVar(group: NavGroupId): GroupColorVar {
  return `--color-group-${group}`;
}

/** kubectl-style short names (R-26-2), keyed by plural resource; every entry
 *  is lowercase and <= SHORT_KIND_MAX chars. Kinds without an entry fall back
 *  to the truncated plural (`shortenKind`). */
const SHORT_NAMES: Readonly<Record<string, string>> = {
  pods: "pod",
  deployments: "deploy",
  daemonsets: "ds",
  statefulsets: "sts",
  replicasets: "rs",
  jobs: "job",
  cronjobs: "cj",
  configmaps: "cm",
  secrets: "sec",
  services: "svc",
  endpoints: "ep",
  endpointslices: "epslice",
  ingresses: "ing",
  ingressclasses: "ingclass",
  networkpolicies: "netpol",
  persistentvolumeclaims: "pvc",
  persistentvolumes: "pv",
  storageclasses: "sc",
  serviceaccounts: "sa",
  roles: "role",
  clusterroles: "crole",
  rolebindings: "rb",
  clusterrolebindings: "crb",
  nodes: "node",
  namespaces: "ns",
  events: "ev",
  resourcequotas: "quota",
  limitranges: "limits",
  horizontalpodautoscalers: "hpa",
  poddisruptionbudgets: "pdb",
  priorityclasses: "pc",
  runtimeclasses: "rtc",
  leases: "lease",
  mutatingwebhookconfigurations: "mwc",
  validatingwebhookconfigurations: "vwc",
  customresourcedefinitions: "crd",
};

const CRD_GROUP = "apiextensions.k8s.io";
const CRD_RESOURCE = "customresourcedefinitions";

function neutralMeta(): KindMeta {
  return { group: null, colorVar: NEUTRAL_COLOR_VAR, short: "", label: "" };
}

/** Meta of a resource by gvr key (`v1/pods`, `apps/v1/deployments`, `cert-manager.io/v1/certificates`). */
export function kindMetaOfGvr(gvr: string): KindMeta {
  // `group/version/resource`, or `version/resource` for the core ("") group.
  // Anything else is unparseable -> neutral, never throws (R-26-1).
  const parts = gvr.split("/");
  let group: string;
  let resource: string;
  if (parts.length === 3) {
    group = parts[0];
    resource = parts[2];
  } else if (parts.length === 2) {
    group = "";
    resource = parts[1];
  } else {
    return neutralMeta();
  }
  if (resource === "") return neutralMeta();
  const navGroup = navGroupOf(group, resource);
  const short = SHORT_NAMES[resource] ?? shortenKind(resource);
  const label =
    group === CRD_GROUP && resource === CRD_RESOURCE
      ? "CustomResourceDefinitions"
      : resource.charAt(0).toUpperCase() + resource.slice(1);
  return {
    group: navGroup,
    colorVar: navGroup === null ? NEUTRAL_COLOR_VAR : groupColorVar(navGroup),
    short,
    label,
  };
}

/** Display labels of the non-resource (tool) tab kinds. Mirrors the tab
 *  labels of `activity.ts` (that module is frozen; `activityTitle` unchanged). */
const TOOL_LABELS: Readonly<Record<ActivityKind, string>> = {
  overview: "Overview",
  workloads: "Pods",
  resources: "Resources",
  inspector: "Inspector",
  yaml: "YAML",
  diff: "Diff",
  logs: "Logs",
  terminal: "Terminal",
  sessions: "Sessions",
  settings: "Settings",
  topology: "Topology",
  ai: "AI",
  helm: "Helm",
};

/** Neutral meta of a non-resource (tool) tab kind: logs, terminal, yaml, settings, ... */
export function toolKindMeta(kind: ActivityKind): KindMeta {
  const short = kind === "terminal" ? "term" : kind === "logs" ? "logs" : "app";
  return { group: null, colorVar: NEUTRAL_COLOR_VAR, short, label: TOOL_LABELS[kind] };
}

/** Truncation rule for kinds without a short-name entry: lowercase; when longer
 *  than `max`, the first `max - 1` chars followed by `…`. */
export function shortenKind(text: string, max: number = SHORT_KIND_MAX): string {
  const lower = text.toLowerCase();
  if (max <= 0) return "";
  return lower.length <= max ? lower : lower.slice(0, max - 1) + "…";
}