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
 *   - `actionsFor` mirrors the backend `supports` matrix exactly;
 *   - every text helper returns plain text (rendered as text nodes only).
 *
 * Stub (`[red]`): helpers return placeholders; adapters reject.
 */
import type {
  Access,
  IpcError,
  MutationAccess,
  MutationAction,
  MutationDone,
  MutationPlan_Serialize,
} from "../bindings";
import type { ResourceRef } from "../manifest/manifest";

export type { Access, MutationAccess, MutationAction, MutationDone, ResourceRef };
export type MutationPlan = MutationPlan_Serialize;

/** Action without parameters (buttons, access matrix). */
export type MutationKind = "delete" | "scale" | "restart";

/** Button / access order. */
export const MUTATION_KINDS: readonly MutationKind[] = ["delete", "scale", "restart"];

export const MUTATION_NEEDS_DESKTOP = "Changing cluster objects needs the k8x desktop app.";

/** Same cap as the backend (`MAX_SCALE_REPLICAS`). */
export const MAX_SCALE_REPLICAS = 1000;

export type PrepareArgs = { clusterId: string; target: ResourceRef; action: MutationAction };
export type ExecuteArgs = { clusterId: string; confirmId: string };

/**
 * `"<version>/<resource>"` (core) or `"<group>/<version>/<resource>"` →
 * `ResourceRef` with `namespace` + `name`; anything else (wrong segment
 * count, empty segment) → `null`.
 */
export function targetFromGvr(gvr: string, namespace: string, name: string): ResourceRef | null {
  void gvr;
  void namespace;
  void name;
  return null;
}

/**
 * Actions offered for `target` — mirrors the backend `supports`: delete for
 * any namespaced target; scale for apps/v1 deployments|statefulsets|replicasets;
 * restart for apps/v1 deployments|statefulsets|daemonsets; cluster-scoped
 * (`namespace` null/absent) → `[]`. Order = `MUTATION_KINDS`.
 */
export function actionsFor(target: ResourceRef): MutationKind[] {
  void target;
  return [];
}

/** Delete, and scale to 0 replicas, require typing the object name (D5). */
export function requiresTypedName(action: MutationAction): boolean {
  void action;
  return false;
}

/**
 * One line naming what will happen, where (design §4.1 table):
 * - delete: `Delete <Kind> <name> in namespace <ns> on context <ctx>`
 * - scale: `Scale <Kind> <name> in namespace <ns> on context <ctx> from <cur> to <n> replicas`
 *   (`currentReplicas` null → `… on context <ctx> to <n> replicas`)
 * - restart: `Restart <Kind> <name> in namespace <ns> on context <ctx>`
 */
export function planSummary(plan: MutationPlan, contextName: string): string {
  void plan;
  void contextName;
  return "";
}

/**
 * Blast-radius lines (design §4.1), in this order, each only when it applies:
 * - `terminating` → `Already being deleted`
 * - delete + controller → `Managed by <Kind> <name> — it may be recreated`
 * - delete + kind !== "Pod" → `Objects it owns are deleted too (background cascade)`
 * - scale to 0 → `Scaling to 0 stops every pod`
 * - restart → `Pods are replaced one by one according to the rollout strategy`
 */
export function blastRadius(plan: MutationPlan): string[] {
  void plan;
  return [];
}

/**
 * Static reason shown next to a denied action:
 * `Not allowed: RBAC denies <verb> <resource>[/scale] in namespace <ns>` —
 * delete → `delete <resource>`, scale → `patch <resource>/scale`,
 * restart → `patch <resource>`.
 */
export function accessReason(kind: MutationKind, target: ResourceRef): string {
  void kind;
  void target;
  return "";
}

/** Status text after a successful execute: `Deleted` / `Scaled` / `Restart requested`. */
export function doneText(done: MutationDone): string {
  void done;
  return "";
}

/** RBAC preflight. Mock: allowed/notApplicable per `actionsFor`; no IPC. */
export async function mutationAccess(clusterId: string, target: ResourceRef): Promise<MutationAccess> {
  void clusterId;
  void target;
  throw { kind: "invalid", message: "not implemented (CS-12-2 stub)" } satisfies IpcError;
}

/** GET + server dry-run; returns the plan holding a single-use `confirmId`. */
export async function prepareMutation(args: PrepareArgs): Promise<MutationPlan> {
  void args;
  throw { kind: "invalid", message: "not implemented (CS-12-2 stub)" } satisfies IpcError;
}

/** Execute exactly what the confirm ticket holds. */
export async function executeMutation(args: ExecuteArgs): Promise<MutationDone> {
  void args;
  throw { kind: "invalid", message: "not implemented (CS-12-2 stub)" } satisfies IpcError;
}

