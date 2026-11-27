/**
 * Activity model (CS-18a, ui-shell §3 + §13.1/§13.3 — frozen in
 * openspec/changes/cs-18a-shell-foundation/design.md §TypeScript).
 *
 * An activity is one tab. It is PINNED at open time to a cluster
 * (`clusterId` = kubeconfig context name) and a namespace (`"*"` = all
 * namespaces) — UXR-1: switching the window's cluster never silently changes
 * what an existing tab means; data tabs of another cluster turn `stale`,
 * session tabs keep running on their pinned context (DECISIONS #29).
 *
 * Pure module: no React, no IPC.
 */
import type { PodColumnState } from "../table/podColumns";

/** Closed enum (ui-shell §13.1). Adding a kind = edit ui-shell.md first. */
export const ACTIVITY_KINDS = [
  "overview",
  "workloads",
  "resources",
  "inspector",
  "yaml",
  "diff",
  "logs",
  "terminal",
  "sessions",
  "settings",
  "topology",
  "ai",
  "helm",
] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

/** Namespace sentinel for "all namespaces" / cluster-scoped (ui-shell §3, §13.9). */
export const ALL_NAMESPACES = "*";

/** P1 zones that hold tab strips (left zone receiving tabs = P2, ui-shell §2.2). */
export const ZONES = ["main", "bottom", "right"] as const;
export type ZoneId = (typeof ZONES)[number];

/** Human label of a zone — used verbatim in "Move to …" menu items. */
export const ZONE_LABELS: Readonly<Record<ZoneId, string>> = {
  main: "Main area",
  bottom: "Bottom panel",
  right: "Right sidebar",
};

/** Display label per kind (ui-shell §3 tab titles, §13.1). */
const KIND_LABELS: Readonly<Record<ActivityKind, string>> = {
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

/**
 * Kinds that are long-lived sessions (logs/exec): they keep running on their
 * pinned context, are never marked stale, and closing them must be confirmed
 * (W5/W7 fallback, ui-shell §13.3) once they carry a `sessionId`.
 */
export const SESSION_KINDS: readonly ActivityKind[] = ["logs", "terminal"];

export type Activity = {
  /** Opaque, never reused within a shell state (`a-<n>`). */
  id: string;
  kind: ActivityKind;
  /** Pinned kubeconfig context name (non-empty). */
  clusterId: string;
  /** Pinned namespace, or {@link ALL_NAMESPACES}. */
  namespace: string;
  /** Kind-specific target key; `"v1/pods"` for the pods view, `""` when none. */
  target: string;
  zone: ZoneId;
  pinned: boolean;
  /** Rust session id for session kinds (CS-10/15); `null` otherwise. */
  sessionId: string | null;
  /**
   * CS-06b-2b: the tab's applied pods filter as a route query
   * (`toRouteQuery(ast)` — NEVER the raw filter text), `workloads` only;
   * ABSENT when the tab has no filter. Restored when the tab becomes live
   * again (history, Alt+←/→). Set through the shell `setRoute` action.
   */
  route?: string;
  /**
   * CS-06b-2c-1 (UXR-11): the tab's pods column state (hidden columns +
   * widths) in canonical form (`normalizeColumnState`), `workloads` only;
   * ABSENT when the tab uses the default columns. Travels with the tab like
   * `route` (history, Alt+←/→) but is NOT part of the filter route — a
   * column change never reopens a watch. Set through the shell `setColumns`
   * action. Not persisted here (CS-07).
   */
  columns?: PodColumnState;
  /**
   * CS-31 (31-3 stub, design §5): split group of a `main` tab, 0 or 1; ABSENT
   * (= 0) when the main area is not split or the tab is not in `main`.
   */
  group?: 0 | 1;
};

/** Per-tab decoration relative to the window's current cluster (UXR-1). */
export type TabBadge = {
  /** The pinned context name when it differs from the window's; else `null`. */
  contextLabel: string | null;
  /** True for non-session kinds whose pinned context ≠ the window's. */
  stale: boolean;
};

/** Tab title, e.g. `Pods · checkout`, `Pods · all namespaces`. */
export function activityTitle(activity: Activity): string {
  if (activity.kind === "workloads") {
    const ns = activity.namespace === ALL_NAMESPACES ? "all namespaces" : activity.namespace;
    return `${KIND_LABELS.workloads} · ${ns}`;
  }
  const label = KIND_LABELS[activity.kind];
  return activity.target === "" ? label : `${label} · ${activity.target}`;
}

/** Context label + stale flag of a tab given the window's cluster (`null` = none). */
export function tabBadge(activity: Activity, windowClusterId: string | null): TabBadge {
  // A window without a cluster counts as a different context (B21).
  const contextLabel = activity.clusterId !== windowClusterId ? activity.clusterId : null;
  // Session tabs keep running on their pinned context — never stale (W5, B20).
  const stale = contextLabel !== null && !SESSION_KINDS.includes(activity.kind);
  return { contextLabel, stale };
}

/** `stale — pinned <ctx> ≠ window <ctx>` (ui-shell §7), `window none` when null. */
export function staleLabel(activity: Activity, windowClusterId: string | null): string {
  return `stale — pinned ${activity.clusterId} ≠ window ${windowClusterId ?? "none"}`;
}

/** True when closing must be confirmed: session kind with a live `sessionId`. */
export function closeRequiresConfirm(activity: Activity): boolean {
  return SESSION_KINDS.includes(activity.kind) && activity.sessionId !== null;
}

/** Dedupe key used by `open` (ui-shell §3): kind + clusterId + namespace + target + zone. */
export function dedupeKey(
  activity: Pick<Activity, "kind" | "clusterId" | "namespace" | "target" | "zone">,
): string {
  // JSON tuple — collision-free through separator chars in names (B25).
  return JSON.stringify([
    activity.kind,
    activity.clusterId,
    activity.namespace,
    activity.target,
    activity.zone,
  ]);
}
