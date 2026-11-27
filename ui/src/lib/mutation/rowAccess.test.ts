/** CS-35 S6 acceptance: row RBAC is cached per (verb, resource, namespace) over the existing access calls. RED until 35-6. */
import { describe, expect, it, vi } from "vitest";
import type { MutationAccess, OpsAccess } from "../bindings";
import { createRowAccess, type RowAccessFetchers } from "./rowAccess";
import type { ResourceRef } from "./mutation";

const ref = (group: string, resource: string, ns: string | null, name: string): ResourceRef => ({
  group,
  version: "v1",
  resource,
  namespace: ns,
  name,
});
const pod = (ns: string, name: string) => ref("", "pods", ns, name);

const MUT: MutationAccess = { delete: "denied", scale: "allowed", restart: "unknown" };
const OPS: OpsAccess = { undo: "allowed", cordon: "denied", drain: "allowed" };

function fakes(over: Partial<RowAccessFetchers> = {}) {
  const mutation = vi.fn(async () => MUT);
  const ops = vi.fn(async () => OPS);
  const fetchers: RowAccessFetchers = { mutation, ops, ...over };
  return { fetchers, mutation, ops };
}

describe("createRowAccess", () => {
  it("maps each verb to its field of the right fetcher", async () => {
    const { fetchers, mutation, ops } = fakes();
    const access = createRowAccess(fetchers);
    expect(await access.get("c1", "delete", pod("a", "p1"))).toBe("denied");
    expect(await access.get("c1", "scale", pod("a", "p1"))).toBe("allowed");
    expect(await access.get("c1", "restart", pod("a", "p1"))).toBe("unknown");
    expect(await access.get("c1", "cordon", ref("", "nodes", null, "n1"))).toBe("denied");
    expect(mutation).toHaveBeenCalled();
    expect(ops).toHaveBeenCalledTimes(1);
  });

  it("one round trip for many rows of the same verb, resource and namespace", async () => {
    const { fetchers, mutation } = fakes();
    const access = createRowAccess(fetchers);
    await access.get("c1", "delete", pod("a", "p1"));
    await access.get("c1", "delete", pod("a", "p2"));
    await access.get("c1", "delete", pod("a", "p3"));
    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it("a different namespace, resource or cluster is a different entry", async () => {
    const { fetchers, mutation } = fakes();
    const access = createRowAccess(fetchers);
    await access.get("c1", "delete", pod("a", "p1"));
    await access.get("c1", "delete", pod("b", "p1"));
    expect(mutation).toHaveBeenCalledTimes(2);
    await access.get("c1", "delete", ref("apps", "deployments", "a", "d1"));
    expect(mutation).toHaveBeenCalledTimes(3);
    await access.get("c2", "delete", pod("a", "p1"));
    expect(mutation).toHaveBeenCalledTimes(4);
  });

  it("caches a denied answer (no re-ask on every menu open)", async () => {
    const { fetchers, mutation } = fakes();
    const access = createRowAccess(fetchers);
    expect(await access.get("c1", "delete", pod("a", "p1"))).toBe("denied");
    expect(await access.get("c1", "delete", pod("a", "p9"))).toBe("denied");
    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it("concurrent identical requests share one in-flight call", async () => {
    let resolve!: (v: MutationAccess) => void;
    const mutation = vi.fn(
      () =>
        new Promise<MutationAccess>((res) => {
          resolve = res;
        }),
    );
    const { fetchers } = fakes({ mutation });
    const access = createRowAccess(fetchers);
    const p1 = access.get("c1", "delete", pod("a", "p1"));
    const p2 = access.get("c1", "delete", pod("a", "p2"));
    resolve({ delete: "allowed", scale: "allowed", restart: "allowed" });
    expect(await p1).toBe("allowed");
    expect(await p2).toBe("allowed");
    expect(mutation).toHaveBeenCalledTimes(1);
  });

  it("a rejected fetch resolves unknown and is not cached", async () => {
    const mutation = vi
      .fn<RowAccessFetchers["mutation"]>()
      .mockRejectedValueOnce({ kind: "other", message: "net" })
      .mockResolvedValue(MUT);
    const { fetchers } = fakes({ mutation });
    const access = createRowAccess(fetchers);
    expect(await access.get("c1", "delete", pod("a", "p1"))).toBe("unknown");
    expect(await access.get("c1", "delete", pod("a", "p1"))).toBe("denied");
    expect(mutation).toHaveBeenCalledTimes(2);
  });

  it("clear() drops every entry", async () => {
    const { fetchers, mutation } = fakes();
    const access = createRowAccess(fetchers);
    await access.get("c1", "delete", pod("a", "p1"));
    access.clear();
    await access.get("c1", "delete", pod("a", "p1"));
    expect(mutation).toHaveBeenCalledTimes(2);
  });
});
