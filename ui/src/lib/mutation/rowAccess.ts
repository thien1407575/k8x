/**
 * CS-35 S6 (35-6): per-row RBAC cache over the EXISTING `mutationAccess` / `opsAccess`
 * (no new IPC). STUB; tests: rowAccess.test.ts. Frozen behaviour:
 * - cache key = (clusterId, verb, group/version/resource, namespace); the object name is NOT part
 *   of the key, so a column of rows of one kind and namespace costs one SSAR round trip;
 * - verbs delete/scale/restart read `fetchers.mutation(...)`, cordon reads `fetchers.ops(...)`;
 * - concurrent identical requests share one in-flight call;
 * - a rejected fetch resolves "unknown" (fail-open for display) and is NOT cached;
 * - `clear()` drops every entry.
 */
import type { Access, MutationAccess, OpsAccess } from "../bindings";
import type { ResourceRef } from "./mutation";

export type AccessVerb = "delete" | "scale" | "restart" | "cordon";

export type RowAccessFetchers = {
  mutation: (clusterId: string, target: ResourceRef) => Promise<MutationAccess>;
  ops: (clusterId: string, target: ResourceRef) => Promise<OpsAccess>;
};

export type RowAccess = {
  get: (clusterId: string, verb: AccessVerb, target: ResourceRef) => Promise<Access>;
  clear: () => void;
};

/** Default fetchers = `mutationAccess` and `opsAccess`. */
export function createRowAccess(_fetchers?: RowAccessFetchers): RowAccess {
  throw new Error("cs-35: not implemented");
}
