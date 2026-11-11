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
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void activity;
  return "";
}

/** Context label + stale flag of a tab given the window's cluster (`null` = none). */
export function tabBadge(activity: Activity, windowClusterId: string | null): TabBadge {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void activity;
  void windowClusterId;
  return { contextLabel: null, stale: false };
}

/** `stale — pinned <ctx> ≠ window <ctx>` (ui-shell §7), `window none` when null. */
export function staleLabel(activity: Activity, windowClusterId: string | null): string {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void activity;
  void windowClusterId;
  return "";
}

/** True when closing must be confirmed: session kind with a live `sessionId`. */
export function closeRequiresConfirm(activity: Activity): boolean {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void activity;
  return false;
}

/** Dedupe key used by `open` (ui-shell §3): kind + clusterId + namespace + target + zone. */
export function dedupeKey(
  activity: Pick<Activity, "kind" | "clusterId" | "namespace" | "target" | "zone">,
): string {
  // CS-18a stub — implementer replaces (design.md §TypeScript).
  void activity;
  return "";
}
