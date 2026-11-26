/**
 * CS-48 [red] — slice 48-3, design.md §4/§5: additive model ids for cluster-scoped kinds.
 * `cordon` / `uncordon` / `drain` on Node, `use-namespace` on Namespace (ids reserved in CS-46 §2).
 * Fails today: the CS-46 model emits none of these ids.
 * Already green and guarded here: an Event keeps Overview + YAML only and has no delete (CS-46).
 */
import { describe, expect, it } from "vitest";
import { inspectorModelOf, type InspectorCaps, type InspectorModelInput } from "./inspectorModel";

const NONE: InspectorCaps = { topology: false, logs: false, shell: false, portForward: false, scale: false, restart: false };
// `unschedulable` is the additive optional input of 48-3; cast so this file type-checks before it exists.
const input = (gvr: string, name: string, namespace: string | null, extra: Record<string, unknown> = {}): InspectorModelInput =>
  ({ gvr, name, namespace, caps: NONE, ...extra }) as unknown as InspectorModelInput;
const ids = (m: ReturnType<typeof inspectorModelOf>) => m.actions.map((a) => a.id);

describe("Node actions", () => {
  it("schedulable (or unknown) node: cordon + drain, no uncordon", () => {
    for (const extra of [{ unschedulable: false }, {}, { unschedulable: null }]) {
      const got = ids(inspectorModelOf(input("v1/nodes", "node-a", null, extra)));
      expect(got).toContain("cordon");
      expect(got).toContain("drain");
      expect(got).not.toContain("uncordon");
    }
  });

  it("cordoned node: uncordon + drain, no cordon", () => {
    const got = ids(inspectorModelOf(input("v1/nodes", "node-a", null, { unschedulable: true })));
    expect(got).toContain("uncordon");
    expect(got).toContain("drain");
    expect(got).not.toContain("cordon");
  });

  it("node actions carry icon + label (#57 aria-label/tooltip), refresh/copy-name once, delete only in the menu", () => {
    const m = inspectorModelOf(input("v1/nodes", "node-a", null, { unschedulable: false }));
    for (const id of ["cordon", "drain"]) {
      const a = m.actions.find((x) => x.id === id);
      expect(a?.icon).toBeTruthy();
      expect(a?.label.length).toBeGreaterThan(0);
    }
    expect(ids(m).filter((x) => x === "refresh")).toHaveLength(1);
    expect(ids(m).filter((x) => x === "copy-name")).toHaveLength(1);
    expect(ids(m)).not.toContain("delete");
    expect(m.menu.filter((x) => x.id === "delete")).toHaveLength(1);
    expect(m.menu.find((x) => x.id === "delete")?.destructive).toBe(true);
  });

  it("a Pod, Namespace or Deployment never gets cordon/uncordon/drain", () => {
    for (const gvr of ["v1/pods", "v1/namespaces", "apps/v1/deployments"]) {
      const got = ids(inspectorModelOf(input(gvr, "x", gvr === "v1/namespaces" ? null : "d", { unschedulable: true })));
      expect(got).not.toContain("cordon");
      expect(got).not.toContain("uncordon");
      expect(got).not.toContain("drain");
    }
  });
});

describe("Namespace action", () => {
  it("offers `use-namespace`; delete stays only in the menu", () => {
    const m = inspectorModelOf(input("v1/namespaces", "payments", null));
    expect(ids(m)).toContain("use-namespace");
    expect(ids(m)).not.toContain("delete");
    expect(m.menu.map((x) => x.id)).toContain("delete");
  });

  it("other kinds never offer `use-namespace`", () => {
    for (const gvr of ["v1/nodes", "v1/pods", "rbac.authorization.k8s.io/v1/roles"]) {
      expect(ids(inspectorModelOf(input(gvr, "x", gvr === "v1/nodes" ? null : "d")))).not.toContain("use-namespace");
    }
  });
});

describe("Event (CS-46 guard, stays green)", () => {
  it("Overview + YAML only, no delete anywhere", () => {
    const m = inspectorModelOf(input("v1/events", "web.1", "checkout"));
    expect(m.tabs).toEqual(["overview", "yaml"]);
    expect(m.menu.some((x) => x.id === "delete")).toBe(false);
    expect(ids(m)).not.toContain("delete");
  });
});
