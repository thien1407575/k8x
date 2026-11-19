/**
 * Workload operations (rollout status / history / undo, node cordon / uncordon
 * / drain) — IPC adapter + pure helpers (CS-22-4/5, Zone C). Implemented by
 * slice 22-4 (everything except `executeDrain`, which is 22-5).
 * Frozen contract: openspec/changes/cs-22-workload-ops/design.md §4.1, pinned
 * by `workload.test.ts` (READ-ONLY).
 *
 * Rules (implementer):
 *   - undo / cordon / uncordon go through the CS-12 adapter
 *     (`prepareMutation` / `executeMutation` with `MutationAction`
 *     `undo` | `cordon` | `uncordon`) — this module never calls
 *     `resource_mutation_*` itself;
 *   - every helper returns plain text (rendered as text nodes only); cluster
 *     strings are never HTML;
 *   - typed `IpcError`s are rethrown verbatim; mock mode: no IPC.
 *
 * The wire types below mirror the Rust DTOs (`k8x_kube::rollout`,
 * `k8x_kube::drain`). Slice 22-5 replaces them with the generated bindings
 * types (same shapes — do not change a field).
 */
import { isMockMode } from "../api";
import { commands, type IpcError } from "../bindings";
import type { ResourceRef } from "../manifest/manifest";

export type { ResourceRef };

// ---- wire types (mirror of the Rust DTOs) -----------------------------------

export type Access = "allowed" | "denied" | "unknown" | "notApplicable";
export type OpsAccess = { undo: Access; cordon: Access; drain: Access };

export type RolloutPhase = "complete" | "inProgress" | "stalled" | "paused" | "notTracked";
export type RolloutStatus = {
  phase: RolloutPhase;
  message: string;
  generation: number;
  observedGeneration: number;
  desired: number;
  updated: number;
  ready: number;
  available: number;
};
export type RolloutRevision = {
  revision: number;
  created: string | null;
  images: string[];
  changeCause: string | null;
  current: boolean;
};
export type RolloutHistory = { revisions: RolloutRevision[]; truncated: boolean };

export type DrainOptions = { deleteEmptydirData: boolean; force: boolean; timeoutSecs: number | null };
export type PodDisposition =
  | "evict"
  | "skipDaemonSet"
  | "skipMirror"
  | "skipTerminating"
  | "blockedUnmanaged"
  | "blockedEmptyDir";
export type PdbPreview = "allowed" | "blocked" | "unknown" | "notChecked";
export type DrainPodPlan = { namespace: string; name: string; disposition: PodDisposition; pdb: PdbPreview };
export type DrainPlan = {
  drainId: string | null;
  node: string;
  alreadyCordoned: boolean;
  pods: DrainPodPlan[];
  evictCount: number;
  skipCount: number;
  blockedCount: number;
  options: DrainOptions;
  expiresInSecs: number;
};
export type PodOutcome = "evicted" | "gone" | "changed" | "blocked" | "failed" | "notAttempted";
export type PodResult = { namespace: string; name: string; outcome: PodOutcome; attempts: number };
export type DrainState = "completed" | "incomplete" | "cancelled" | "timedOut" | "aborted";
export type DrainSummary = { state: DrainState; cordoned: boolean; results: PodResult[] };
export type DrainEvent =
  | { kind: "started"; total: number }
  | { kind: "cordoned" }
  | { kind: "podRetrying"; namespace: string; name: string; attempt: number }
  | { kind: "podDone"; result: PodResult }
  | { kind: "finished"; summary: DrainSummary };

// ---- constants --------------------------------------------------------------

/** Operations offered by this change (buttons, access matrix). */
export type OpsKind = "undo" | "cordon" | "uncordon" | "drain";

export const WORKLOAD_NEEDS_DESKTOP = "Workload operations need the k8x desktop app.";
/** Mirrors the backend `DRAIN_MAX_TIMEOUT_SECS`. */
export const DRAIN_MAX_TIMEOUT_SECS = 1800;

/** Backend `ROLLOUT_KINDS` — apps/v1 only. */
const ROLLOUT_RESOURCES: ReadonlySet<string> = new Set(["deployments", "statefulsets", "daemonsets"]);

const NEEDS_DESKTOP: IpcError = { kind: "invalid", message: WORKLOAD_NEEDS_DESKTOP };

// ---- pure helpers -----------------------------------------------------------

/** `ResourceRef` of a node: core `v1/nodes`, `namespace: null`. */
export function nodeTarget(name: string): ResourceRef {
  return { group: "", version: "v1", resource: "nodes", namespace: null, name };
}

/** Rollout status / history / undo are offered for namespaced apps/v1 deployments|statefulsets|daemonsets. */
export function rolloutSupported(target: ResourceRef): boolean {
  return (
    target.namespace !== null &&
    target.namespace !== "" &&
    target.group === "apps" &&
    target.version === "v1" &&
    ROLLOUT_RESOURCES.has(target.resource)
  );
}

/** True for the cluster-scoped core v1 nodes target (the one CS-12 D3 relaxation, design D2). */
function isNode(target: ResourceRef): boolean {
  return (
    target.group === "" &&
    target.version === "v1" &&
    target.resource === "nodes" &&
    (target.namespace === null || target.namespace === "")
  );
}

/**
 * Operations for `target`: apps/v1 deployments|statefulsets|daemonsets ⇒ `["undo"]`;
 * `v1/nodes` (cluster-scoped) ⇒ `unschedulable === true` ⇒ `["uncordon","drain"]`,
 * `false` ⇒ `["cordon","drain"]`, `null`/`undefined` (unknown) ⇒ `["cordon","uncordon","drain"]`;
 * anything else ⇒ `[]`.
 */
export function opsActionsFor(target: ResourceRef, unschedulable?: boolean | null): OpsKind[] {
  if (rolloutSupported(target)) return ["undo"];
  if (isNode(target)) {
    if (unschedulable === true) return ["uncordon", "drain"];
    if (unschedulable === false) return ["cordon", "drain"];
    return ["cordon", "uncordon", "drain"];
  }
  return [];
}

/**
 * Drain phrase — maintainer ruling 2026-11-16: drain needs Confirm only, with
 * or without `force` / `deleteEmptydirData`, so this is always `null`. The
 * risk options stay explicit opt-in checkboxes (default off).
 */
export function requiredDrainPhrase(options: DrainOptions): string | null {
  void options;
  return null;
}

/** undo / cordon / uncordon need Confirm only (`null`); delete/scale/restart keep the CS-12 rules. */
export function requiredOpsPhrase(action: { type: string }): string | null {
  void action;
  return null;
}

/** `{ tone, label }` of a rollout status badge (tone: ok | progress | warn | muted). */
export function rolloutBadge(status: RolloutStatus): { tone: "ok" | "progress" | "warn" | "muted"; label: string } {
  switch (status.phase) {
    case "complete":
      return { tone: "ok", label: "Rolled out" };
    case "inProgress":
      return { tone: "progress", label: `Rolling out: ${status.message}` };
    case "stalled":
      return { tone: "warn", label: `Stalled: ${status.message}` };
    case "paused":
      return { tone: "warn", label: "Paused" };
    case "notTracked":
      return { tone: "muted", label: "Not tracked (OnDelete)" };
  }
}

/** One line per revision: `#<n> <images joined ", "> — <changeCause>` + ` (current)`. */
export function revisionLabel(rev: RolloutRevision): string {
  let out = `#${rev.revision}`;
  if (rev.images.length > 0) out += ` ${rev.images.join(", ")}`;
  if (rev.changeCause !== null && rev.changeCause !== "") out += ` — ${rev.changeCause}`;
  if (rev.current) out += " (current)";
  return out;
}

/** `Undo <Kind> <name> in namespace <ns> on context <ctx> to revision <n> (<images>)`. */
export function undoSummary(
  target: ResourceRef,
  kind: string,
  revision: RolloutRevision,
  contextName: string,
): string {
  const base = `Undo ${kind} ${target.name} in namespace ${target.namespace ?? ""} on context ${contextName} to revision ${revision.revision}`;
  return revision.images.length > 0 ? `${base} (${revision.images.join(", ")})` : base;
}

/** `Cordon node <name> on context <ctx>` / `Uncordon node <name> on context <ctx>`. */
export function cordonSummary(kind: "cordon" | "uncordon", node: string, contextName: string): string {
  return `${kind === "cordon" ? "Cordon" : "Uncordon"} node ${node} on context ${contextName}`;
}

/** One line per pod in the drain preview (design §4.1). */
export function drainPodLine(pod: DrainPodPlan): string {
  const id = `${pod.namespace}/${pod.name}`;
  switch (pod.disposition) {
    case "evict":
      return pod.pdb === "blocked"
        ? `${id} — will be evicted (a PodDisruptionBudget blocks it right now; k8x retries)`
        : `${id} — will be evicted`;
    case "skipDaemonSet":
      return `${id} — skipped (DaemonSet pod)`;
    case "skipMirror":
      return `${id} — skipped (static pod)`;
    case "skipTerminating":
      return `${id} — skipped (already terminating)`;
    case "blockedUnmanaged":
      return `${id} — blocked (not managed by a controller; needs Force)`;
    case "blockedEmptyDir":
      return `${id} — blocked (uses emptyDir; needs Delete emptyDir data)`;
  }
}

/** One actionable hint per blocked pod, naming the option that unblocks it. */
export function drainBlockerHints(plan: DrainPlan): string[] {
  const hints: string[] = [];
  for (const pod of plan.pods) {
    const id = `${pod.namespace}/${pod.name}`;
    if (pod.disposition === "blockedUnmanaged") {
      hints.push(`${id} is not managed by a controller — enable "Force" to evict it (it will not be recreated)`);
    } else if (pod.disposition === "blockedEmptyDir") {
      hints.push(`${id} uses emptyDir — enable "Delete emptyDir data" to evict it (its data is lost)`);
    }
  }
  return hints;
}

/** Final sentence of a drain summary (design §4.1; pluralization pinned by workload.test.ts). */
export function drainSummaryText(summary: DrainSummary): string {
  const evicted = summary.results.filter((r) => r.outcome === "evicted" || r.outcome === "gone").length;
  if (summary.state === "completed") {
    return `Drain complete: ${evicted} ${evicted === 1 ? "pod" : "pods"} evicted. Node stays cordoned.`;
  }
  if (summary.state === "aborted" && !summary.cordoned) {
    return "Drain aborted: the node could not be cordoned. Nothing was evicted.";
  }
  const stateText =
    summary.state === "timedOut"
      ? "timed out"
      : summary.state === "incomplete"
        ? "incomplete"
        : summary.state === "cancelled"
          ? "cancelled"
          : "aborted";
  const rest = summary.results.length - evicted;
  return `Drain ${stateText}: ${evicted} evicted, ${rest} not evicted. Node stays cordoned.`;
}

/** `Not allowed: RBAC denies <verbs> …` for a denied ops kind (design §4.1). */
export function opsAccessReason(kind: OpsKind, target: ResourceRef): string {
  switch (kind) {
    case "undo":
      return `Not allowed: RBAC denies patch ${target.resource} in namespace ${target.namespace ?? ""}`;
    case "cordon":
    case "uncordon":
      return "Not allowed: RBAC denies patch nodes";
    case "drain":
      return "Not allowed: RBAC denies patch nodes, list pods, create pods/eviction";
  }
}

// ---- IPC adapter ------------------------------------------------------------

/** Unwrap the tauri-specta `typedError` result; rethrow the `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

/** RBAC preflight (display-only, fail-open). Mock: allowed/notApplicable per `opsActionsFor`; no IPC. */
export async function opsAccess(clusterId: string, target: ResourceRef): Promise<OpsAccess> {
  if (isMockMode()) {
    const actions = opsActionsFor(target);
    return {
      undo: actions.includes("undo") ? "allowed" : "notApplicable",
      cordon: actions.includes("cordon") || actions.includes("uncordon") ? "allowed" : "notApplicable",
      drain: actions.includes("drain") ? "allowed" : "notApplicable",
    };
  }
  return unwrap(commands.workloadOpsAccess(clusterId, target));
}

/** Live rollout status (the panel polls this every 2 s while open — design D5). */
export async function rolloutStatus(clusterId: string, target: ResourceRef): Promise<RolloutStatus> {
  if (isMockMode()) throw NEEDS_DESKTOP;
  return unwrap(commands.workloadRolloutStatus(clusterId, target));
}

/** Revision history, newest first (≤ 50). */
export async function rolloutHistory(clusterId: string, target: ResourceRef): Promise<RolloutHistory> {
  if (isMockMode()) throw NEEDS_DESKTOP;
  return unwrap(commands.workloadRolloutHistory(clusterId, target));
}

/** Drain preview + ticket (22-5 wires the dialog; the adapter is pinned here). */
export async function prepareDrain(args: {
  clusterId: string;
  node: string;
  options: DrainOptions;
}): Promise<DrainPlan> {
  if (isMockMode()) throw NEEDS_DESKTOP;
  return unwrap(commands.nodeDrainPrepare({ clusterId: args.clusterId, node: args.node, options: args.options }));
}

/** Cancel a running drain (the safe direction — no confirmation step). */
export async function cancelDrain(drainId: string): Promise<boolean> {
  if (isMockMode()) throw NEEDS_DESKTOP;
  return unwrap(commands.nodeDrainCancel(drainId));
}

/**
 * Execute exactly what the drain ticket holds (CS-22-5, design D9/D10/D13):
 * ONE `Channel` per execute (CS-15 pattern), `onmessage` set BEFORE the
 * invoke, every `DrainEvent` forwarded synchronously in order; the command
 * future awaits the whole run and also resolves the final `DrainSummary`.
 * The request carries exactly `{ clusterId, drainId }` — never a target or
 * options (they live in the ticket). Mock mode: rejects, no IPC.
 * STUB (red): implemented by slice 22-5.
 */
export async function executeDrain(
  args: { clusterId: string; drainId: string },
  onEvent: (event: DrainEvent) => void,
): Promise<DrainSummary> {
  void args;
  void onEvent;
  throw new Error("executeDrain: not implemented (CS-22-5 red stub)");
}
