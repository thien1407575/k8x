/**
 * Workload operations (rollout status / history / undo, node cordon / uncordon
 * / drain) — IPC adapter + pure helpers (CS-22-4/5, Zone C). STUB (red):
 * exports, signatures and constants are final; bodies are implemented by
 * slices 22-4 (everything except drain) and 22-5 (drain dialog wiring).
 * Frozen contract: openspec/changes/cs-22-workload-ops/design.md §4.1, pinned
 * by `workload.test.ts`.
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
 * `k8x_kube::drain`). Slices 22-1/22-3 register the commands; once
 * `just gen-types` emits them, replace these hand-written types with the
 * generated ones (same shapes — do not change a field).
 */
import type { IpcError } from "../bindings";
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
/** Typed confirmation of a plain drain (always required). */
export const CONFIRM_PHRASE_DRAIN = "drain";
/** Typed confirmation when `force` or `deleteEmptydirData` is on (never skippable). */
export const CONFIRM_PHRASE_FORCE_DRAIN = "force drain";
/** Mirrors the backend `DRAIN_MAX_TIMEOUT_SECS`. */
export const DRAIN_MAX_TIMEOUT_SECS = 1800;

const NOT_IMPLEMENTED: IpcError = { kind: "invalid", message: "not implemented (cs-22 stub)" };

/** Marks the stub parameters as used (the implementer deletes this helper with the stubs). */
function stub(...args: unknown[]): void {
  void args;
}

// ---- pure helpers (STUB) ----------------------------------------------------

/** `ResourceRef` of a node: core `v1/nodes`, `namespace: null`. */
export function nodeTarget(name: string): ResourceRef {
  stub(name);
  return { group: "", version: "v1", resource: "nodes", namespace: null, name: "" };
}

/** Rollout status / history / undo are offered for namespaced apps/v1 deployments|statefulsets|daemonsets. */
export function rolloutSupported(target: ResourceRef): boolean {
  stub(target);
  return true;
}

/**
 * Operations for `target`: apps/v1 deployments|statefulsets|daemonsets ⇒ `["undo"]`;
 * `v1/nodes` (cluster-scoped) ⇒ `unschedulable === true` ⇒ `["uncordon","drain"]`,
 * `false` ⇒ `["cordon","drain"]`, `null`/`undefined` (unknown) ⇒ `["cordon","uncordon","drain"]`;
 * anything else ⇒ `[]`.
 */
export function opsActionsFor(target: ResourceRef, unschedulable?: boolean | null): OpsKind[] {
  stub(target, unschedulable);
  return ["undo"];
}

/**
 * Drain phrase — ALWAYS non-null: `force drain` when `force` or
 * `deleteEmptydirData` is on, else `drain`. No skip option exists for drain.
 */
export function requiredDrainPhrase(options: DrainOptions): string {
  stub(options);
  return "";
}

/** undo / cordon / uncordon need Confirm only (`null`); delete/scale/restart keep the CS-12 rules. */
export function requiredOpsPhrase(action: { type: string }): string | null {
  stub(action);
  return "";
}

/** `{ tone, label }` of a rollout status badge (tone: ok | progress | warn | muted). */
export function rolloutBadge(status: RolloutStatus): { tone: "ok" | "progress" | "warn" | "muted"; label: string } {
  stub(status);
  return { tone: "muted", label: "" };
}

/** One line per revision: `#<n> <images joined ", "> — <changeCause>` + ` (current)`. */
export function revisionLabel(rev: RolloutRevision): string {
  stub(rev);
  return "";
}

/** `Undo <Kind> <name> in namespace <ns> on context <ctx> to revision <n> (<images>)`. */
export function undoSummary(
  target: ResourceRef,
  kind: string,
  revision: RolloutRevision,
  contextName: string,
): string {
  stub(target, kind, revision, contextName);
  return "";
}

/** `Cordon node <name> on context <ctx>` / `Uncordon node <name> on context <ctx>`. */
export function cordonSummary(kind: "cordon" | "uncordon", node: string, contextName: string): string {
  stub(kind, node, contextName);
  return "";
}

/** One line per pod in the drain preview (see design §4.1). */
export function drainPodLine(pod: DrainPodPlan): string {
  stub(pod);
  return "";
}

/** One actionable hint per blocked pod, naming the option that unblocks it. */
export function drainBlockerHints(plan: DrainPlan): string[] {
  stub(plan);
  return [];
}

/** Final sentence of a drain summary (see design §4.1). */
export function drainSummaryText(summary: DrainSummary): string {
  stub(summary);
  return "";
}

/** `Not allowed: RBAC denies <verbs> …` for a denied ops kind (see design §4.1). */
export function opsAccessReason(kind: OpsKind, target: ResourceRef): string {
  stub(kind, target);
  return "";
}

// ---- IPC adapter (STUB) -----------------------------------------------------

export async function opsAccess(clusterId: string, target: ResourceRef): Promise<OpsAccess> {
  stub(clusterId, target);
  throw NOT_IMPLEMENTED;
}

export async function rolloutStatus(clusterId: string, target: ResourceRef): Promise<RolloutStatus> {
  stub(clusterId, target);
  throw NOT_IMPLEMENTED;
}

export async function rolloutHistory(clusterId: string, target: ResourceRef): Promise<RolloutHistory> {
  stub(clusterId, target);
  throw NOT_IMPLEMENTED;
}

export async function prepareDrain(args: {
  clusterId: string;
  node: string;
  options: DrainOptions;
}): Promise<DrainPlan> {
  stub(args);
  throw NOT_IMPLEMENTED;
}

export async function cancelDrain(drainId: string): Promise<boolean> {
  stub(drainId);
  throw NOT_IMPLEMENTED;
}
