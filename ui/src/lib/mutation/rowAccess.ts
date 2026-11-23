/**
 * CS-35 S6 (35-6): per-row RBAC cache over the EXISTING `mutationAccess` / `opsAccess`
 * (no new IPC). Tests: rowAccess.test.ts. Behaviour:
 * - cache key = (clusterId, verb, group/version/resource, namespace); the object name is NOT part
 *   of the key, so a column of rows of one kind and namespace costs one SSAR round trip;
 * - verbs delete/scale/restart read `fetchers.mutation(...)`, cordon reads `fetchers.ops(...)`;
 * - concurrent identical requests share one in-flight call;
 * - a rejected fetch resolves "unknown" (fail-open for display) and is NOT cached;
 * - `clear()` drops every entry.
 */
import type { Access, MutationAccess, OpsAccess } from "../bindings";
import { opsAccess } from "../workload/workload";
import { mutationAccess, type ResourceRef } from "./mutation";

export type AccessVerb = "delete" | "scale" | "restart" | "cordon";

export type RowAccessFetchers = {
  mutation: (clusterId: string, target: ResourceRef) => Promise<MutationAccess>;
  ops: (clusterId: string, target: ResourceRef) => Promise<OpsAccess>;
};

export type RowAccess = {
  get: (clusterId: string, verb: AccessVerb, target: ResourceRef) => Promise<Access>;
  clear: () => void;
};

const DEFAULT_FETCHERS: RowAccessFetchers = { mutation: mutationAccess, ops: opsAccess };

/** Default fetchers = `mutationAccess` and `opsAccess`. */
export function createRowAccess(fetchers: RowAccessFetchers = DEFAULT_FETCHERS): RowAccess {
  // Holds the in-flight promise too, so concurrent callers share one round trip.
  const cache = new Map<string, Promise<Access>>();

  const fetchVerb = async (clusterId: string, verb: AccessVerb, target: ResourceRef): Promise<Access> => {
    if (verb === "cordon") return (await fetchers.ops(clusterId, target)).cordon;
    return (await fetchers.mutation(clusterId, target))[verb];
  };

  return {
    get(clusterId, verb, target) {
      const key = [clusterId, verb, target.group, target.version, target.resource, target.namespace ?? ""].join("|");
      const hit = cache.get(key);
      if (hit) return hit;
      const pending = fetchVerb(clusterId, verb, target).catch((): Access => {
        cache.delete(key);
        return "unknown";
      });
      cache.set(key, pending);
      return pending;
    },
    clear() {
      cache.clear();
    },
  };
}
