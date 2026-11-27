/**
 * Confirmed mutations (delete / scale / rollout restart) IPC adapter + pure
 * helpers (CS-12-2, Zone C). The only module that calls the
 * `resource_mutation_*` commands. Frozen contract:
 * openspec/changes/cs-12-mutations/design.md §4.1 (pinned by
 * `mutation.test.ts`).
 *
 * Rules (implementer):
 *   - `mutationAccess` sends exactly `(clusterId, target)`;
 *     `prepareMutation` exactly `{ clusterId, target, action }`;
 *     `executeMutation` exactly `{ clusterId, confirmId }` — never a context,
 *     kubeconfig, replicas or force flag at execute time (the ticket holds
 *     what was reviewed);
 *   - typed `IpcError`s are rethrown verbatim (as `api.ts` `unwrap`);
 *   - `isMockMode()` ⇒ `mutationAccess` resolves `allowed` for every
 *     applicable action (`notApplicable` otherwise); `prepareMutation` /
 *     `executeMutation` reject with
 *     `{ kind: "invalid", message: MUTATION_NEEDS_DESKTOP }`, no IPC;
 *   - CS-54: under `isDemoMode()` (checked BEFORE the mock branch) they serve
 *     the simulated, single-use tickets of `mock/demoWrites.ts` instead;
 *   - `actionsFor` mirrors the backend `supports` matrix exactly;
 *   - every text helper returns plain text (rendered as text nodes only).
 */
import { isDemoMode, isMockMode } from "../api";
import { demoExecuteMutation, demoPrepareMutation } from "../mock/demoWrites";
import {
  commands,
  type Access,
  type IpcError,
  type MutationAccess,
  type MutationAction,
  type MutationDone,
  type MutationPlan_Serialize,
} from "../bindings";
import type { ResourceRef } from "../manifest/manifest";

export type { Access, MutationAccess, MutationAction, MutationDone, ResourceRef };
export type MutationPlan = MutationPlan_Serialize;

/** Action without parameters (buttons, access matrix). */
export type MutationKind = "delete" | "scale" | "restart";

/** Button / access order. */
export const MUTATION_KINDS: readonly MutationKind[] = ["delete", "scale", "restart"];

export const MUTATION_NEEDS_DESKTOP = "Changing cluster objects needs the k8x desktop app.";

/** Typed confirmation for delete (maintainer ruling 2026-11-15): the literal word, not the object name. */
export const CONFIRM_PHRASE_DELETE = "delete";
/** Typed confirmation for force delete (pods, grace period 0) — required even when the delete skip option is on. */
export const CONFIRM_PHRASE_FORCE = "force delete";

/** Same cap as the backend (`MAX_SCALE_REPLICAS`). */
export const MAX_SCALE_REPLICAS = 1000;

/** Backend `SCALABLE` — apps/v1 only. */
const SCALABLE_RESOURCES: ReadonlySet<string> = new Set(["deployments", "statefulsets", "replicasets"]);
/** Backend `RESTARTABLE` — apps/v1 only. */
const RESTARTABLE_RESOURCES: ReadonlySet<string> = new Set(["deployments", "statefulsets", "daemonsets"]);

export type PrepareArgs = { clusterId: string; target: ResourceRef; action: MutationAction };
export type ExecuteArgs = { clusterId: string; confirmId: string };

/**
 * `"<version>/<resource>"` (core) or `"<group>/<version>/<resource>"` →
 * `ResourceRef` with `namespace` + `name`; anything else (wrong segment
 * count, empty segment) → `null`.
 */
export function targetFromGvr(gvr: string, namespace: string, name: string): ResourceRef | null {
  const parts = gvr.split("/");
  if (parts.some((p) => p === "")) return null;
  if (parts.length === 2) {
    return { group: "", version: parts[0], resource: parts[1], namespace, name };
  }
  if (parts.length === 3) {
    return { group: parts[0], version: parts[1], resource: parts[2], namespace, name };
  }
  return null;
}

/**
 * Actions offered for `target` — mirrors the backend `supports`: delete for
 * any namespaced target; scale for apps/v1 deployments|statefulsets|replicasets;
 * restart for apps/v1 deployments|statefulsets|daemonsets; cluster-scoped
 * (`namespace` null/absent) → `[]`. Order = `MUTATION_KINDS`.
 */
export function actionsFor(target: ResourceRef): MutationKind[] {
  if (target.namespace === null || target.namespace === "") return [];
  const out: MutationKind[] = ["delete"];
  const appsV1 = target.group === "apps" && target.version === "v1";
  if (appsV1 && SCALABLE_RESOURCES.has(target.resource)) out.push("scale");
  if (appsV1 && RESTARTABLE_RESOURCES.has(target.resource)) out.push("restart");
  return out;
}

/** CS-28: impact class of a high-impact cluster-scoped kind (warning copy, design D7). */
export type ClusterImpact = "namespace" | "crd" | "node" | "volume" | "webhook" | "apiService" | "accessControl";

/**
 * CS-28 — actions for a cluster-scoped target (namespace null/""):
 * `["delete"]` only; `[]` for namespaced targets. Scope is the CALLER's
 * claim — the backend proves it from discovery (`ClusterScopeProof`); this
 * helper never offers scale/restart. Contract:
 * openspec/changes/cs-28-cluster-scoped-delete/design.md §4 (D8).
 */
export function clusterActionsFor(target: ResourceRef): MutationKind[] {
  if (target.namespace === null || target.namespace === "") return ["delete"];
  return [];
}

/** Backend `PROTECTED_NAMESPACES` (CS-28 design D4) — hard refusal, no override. */
const PROTECTED_NAMESPACES: ReadonlySet<string> = new Set(["default", "kube-system", "kube-public", "kube-node-lease"]);
const RBAC_GROUP = "rbac.authorization.k8s.io";

/**
 * CS-28 — mirrors the backend `protected_cluster_object` (design D4):
 * core-group namespaces on the system list; ClusterRole/ClusterRoleBinding
 * in the exact RBAC group named `cluster-admin` or starting `system:`.
 * Match is group+resource+name — version ignored, lookalike groups are NOT
 * protected. Pure display hint; the backend refuses again before any request.
 */
export function isProtectedClusterObject(target: ResourceRef): boolean {
  if (target.group === "" && target.resource === "namespaces" && PROTECTED_NAMESPACES.has(target.name)) return true;
  return (
    target.group === RBAC_GROUP &&
    (target.resource === "clusterroles" || target.resource === "clusterrolebindings") &&
    (target.name === "cluster-admin" || target.name.startsWith("system:"))
  );
}

/**
 * CS-28 — impact class from group+resource only (design D7), for
 * cluster-scoped targets; `null` for ordinary kinds, lookalike groups and
 * namespaced targets. Version is ignored.
 */
export function clusterImpact(target: ResourceRef): ClusterImpact | null {
  if (target.namespace !== null && target.namespace !== "") return null;
  const { group, resource } = target;
  if (group === "") {
    if (resource === "namespaces") return "namespace";
    if (resource === "nodes") return "node";
    if (resource === "persistentvolumes") return "volume";
    return null;
  }
  if (group === "apiextensions.k8s.io" && resource === "customresourcedefinitions") return "crd";
  if (
    group === "admissionregistration.k8s.io" &&
    (resource === "validatingwebhookconfigurations" || resource === "mutatingwebhookconfigurations")
  ) {
    return "webhook";
  }
  if (group === "apiregistration.k8s.io" && resource === "apiservices") return "apiService";
  if (group === RBAC_GROUP && (resource === "clusterroles" || resource === "clusterrolebindings")) return "accessControl";
  return null;
}

/** Force delete is offered for namespaced core v1 pods only (mirrors backend `supports_force_delete`). */
export function supportsForceDelete(target: ResourceRef): boolean {
  return (
    target.group === "" &&
    target.version === "v1" &&
    target.resource === "pods" &&
    target.namespace !== null &&
    target.namespace !== ""
  );
}

/**
 * Phrase the user must type before Confirm is enabled, or `null` (Confirm only):
 * - delete → `CONFIRM_PHRASE_DELETE` unless `typedDeleteConfirm` is false (default true);
 * - forceDelete → `CONFIRM_PHRASE_FORCE` ALWAYS (the skip option never applies);
 * - scale (including 0) and restart → `null`;
 * - undo / cordon / uncordon (CS-22) → `null` (Confirm-only, design D11).
 * Comparison by the dialog is exact, case-sensitive, no trimming.
 */
export function requiredPhrase(action: MutationAction, typedDeleteConfirm = true): string | null {
  switch (action.type) {
    case "delete":
      return typedDeleteConfirm ? CONFIRM_PHRASE_DELETE : null;
    case "forceDelete":
      return CONFIRM_PHRASE_FORCE;
    case "scale":
    case "restart":
    case "undo":
    case "cordon":
    case "uncordon":
      return null;
  }
}

/**
 * One line naming what will happen, where (design §4.1 table):
 * - delete: `Delete <Kind> <name> in namespace <ns> on context <ctx>`
 * - forceDelete: `Force delete <Kind> <name> in namespace <ns> on context <ctx>`
 * - scale: `Scale <Kind> <name> in namespace <ns> on context <ctx> from <cur> to <n> replicas`
 *   (`currentReplicas` null → `… on context <ctx> to <n> replicas`)
 * - restart: `Restart <Kind> <name> in namespace <ns> on context <ctx>`
 * - undo (CS-22): `Undo <Kind> <name> in namespace <ns> on context <ctx> to revision <n>`
 *   (revision images come from rollout history, not the plan — design D1)
 * - cordon / uncordon (CS-22): `Cordon node <name> on context <ctx>` / `Uncordon node …`
 */
export function planSummary(plan: MutationPlan, contextName: string): string {
  const what = `${plan.kind} ${plan.name} in namespace ${plan.namespace} on context ${contextName}`;
  switch (plan.action.type) {
    case "delete":
      return `Delete ${what}`;
    case "forceDelete":
      return `Force delete ${what}`;
    case "restart":
      return `Restart ${what}`;
    case "scale": {
      const from = plan.currentReplicas === null ? "" : `from ${plan.currentReplicas} `;
      return `Scale ${what} ${from}to ${plan.action.replicas} replicas`;
    }
    case "undo":
      return `Undo ${what} to revision ${plan.action.revision}`;
    case "cordon":
      return `Cordon node ${plan.name} on context ${contextName}`;
    case "uncordon":
      return `Uncordon node ${plan.name} on context ${contextName}`;
  }
}

/**
 * Blast-radius lines (design §4.1), in this order, each only when it applies:
 * - `terminating` → `Already being deleted`
 * - delete|forceDelete + controller → `Managed by <Kind> <name> — it may be recreated`
 * - delete (not force) + kind !== "Pod" → `Objects it owns are deleted too (background cascade)`
 * - forceDelete → `Grace period 0: the pod is removed immediately, without a clean shutdown`
 * - scale to 0 → `Scaling to 0 stops every pod`
 * - restart → `Pods are replaced one by one according to the rollout strategy`
 */
export function blastRadius(plan: MutationPlan): string[] {
  const lines: string[] = [];
  const action = plan.action;
  if (plan.terminating) lines.push("Already being deleted");
  if ((action.type === "delete" || action.type === "forceDelete") && plan.controller !== null) {
    lines.push(`Managed by ${plan.controller.kind} ${plan.controller.name} — it may be recreated`);
  }
  if (action.type === "delete" && plan.kind !== "Pod") {
    lines.push("Objects it owns are deleted too (background cascade)");
  }
  if (action.type === "forceDelete") {
    lines.push("Grace period 0: the pod is removed immediately, without a clean shutdown");
  }
  if (action.type === "scale" && action.replicas === 0) lines.push("Scaling to 0 stops every pod");
  if (action.type === "restart") lines.push("Pods are replaced one by one according to the rollout strategy");
  return lines;
}

/**
 * Static reason shown next to a denied action:
 * `Not allowed: RBAC denies <verb> <resource>[/scale] in namespace <ns>` —
 * delete → `delete <resource>`, scale → `patch <resource>/scale`,
 * restart → `patch <resource>`. CS-28: a cluster-scoped target (namespace
 * null/"") names verb + resource only — no namespace part (design §4).
 */
export function accessReason(kind: MutationKind, target: ResourceRef): string {
  const verb =
    kind === "delete"
      ? `delete ${target.resource}`
      : kind === "scale"
        ? `patch ${target.resource}/scale`
        : `patch ${target.resource}`;
  const where =
    target.namespace === null || target.namespace === "" ? "" : ` in namespace ${target.namespace}`;
  return `Not allowed: RBAC denies ${verb}${where}`;
}

/** Status text after a successful execute: `Deleted` (delete and forceDelete) / `Scaled` / `Restart requested` / `Undone` / `Cordoned` / `Uncordoned` (CS-22). */
export function doneText(done: MutationDone): string {
  switch (done.action.type) {
    case "delete":
    case "forceDelete":
      return "Deleted";
    case "scale":
      return "Scaled";
    case "restart":
      return "Restart requested";
    case "undo":
      return "Undone";
    case "cordon":
      return "Cordoned";
    case "uncordon":
      return "Uncordoned";
  }
}

/** Unwrap the tauri-specta `typedError` result; rethrow the `IpcError` as-is. */
async function unwrap<T>(
  result: Promise<{ status: "ok"; data: T } | { status: "error"; error: IpcError }>,
): Promise<T> {
  const settled = await result;
  if (settled.status === "error") throw settled.error;
  return settled.data;
}

/**
 * CS-28 (G2 L2): the wire names cluster scope with `null`; some UI paths
 * carry `""` (an absent command arg, a legacy row). Normalize BEFORE IPC —
 * the backend refuses `Some("")` (it is not a namespace), so a
 * cluster-scoped target must travel as `null`. Pure copy; a target whose
 * namespace is not `""` is returned unchanged (same reference).
 */
function ipcTarget(target: ResourceRef): ResourceRef {
  return target.namespace === "" ? { ...target, namespace: null } : target;
}

/** RBAC preflight. Mock: allowed/notApplicable per `actionsFor`; no IPC. */
export async function mutationAccess(clusterId: string, target: ResourceRef): Promise<MutationAccess> {
  if (isMockMode()) {
    const applicable = actionsFor(target);
    return {
      delete: applicable.includes("delete") ? "allowed" : "notApplicable",
      scale: applicable.includes("scale") ? "allowed" : "notApplicable",
      restart: applicable.includes("restart") ? "allowed" : "notApplicable",
    };
  }
  return unwrap(commands.resourceMutationAccess(clusterId, ipcTarget(target)));
}

/** GET + server dry-run; returns the plan holding a single-use `confirmId`. */
export async function prepareMutation(args: PrepareArgs): Promise<MutationPlan> {
  if (isDemoMode()) return demoPrepareMutation(args);
  if (isMockMode()) throw { kind: "invalid", message: MUTATION_NEEDS_DESKTOP } satisfies IpcError;
  return unwrap(
    commands.resourceMutationPrepare({
      clusterId: args.clusterId,
      target: ipcTarget(args.target),
      action: args.action,
    }),
  );
}

/** Execute exactly what the confirm ticket holds. */
export async function executeMutation(args: ExecuteArgs): Promise<MutationDone> {
  if (isDemoMode()) return demoExecuteMutation(args);
  if (isMockMode()) throw { kind: "invalid", message: MUTATION_NEEDS_DESKTOP } satisfies IpcError;
  return unwrap(commands.resourceMutationExecute({ clusterId: args.clusterId, confirmId: args.confirmId }));
}

