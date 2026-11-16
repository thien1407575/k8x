/**
 * CS-21-2a acceptance - generic object inspector model (header of ./object.ts).
 */
import { describe, expect, it } from "vitest";
import { OVERVIEW_VALUE_MAX, objectInspectorTarget, objectRefOf, overviewRows, parseObjectTarget } from "./object";
import type { TableColumn } from "../bindings";

const col = (name: string, format = ""): TableColumn => ({ name, type: "string", format, priority: 0, description: "" });

describe("object target codec", () => {
  it("round-trips core, grouped and colon-named objects", () => {
    expect(objectInspectorTarget("v1/configmaps", "app-config")).toBe("obj/v1/configmaps@app-config");
    for (const [gvr, name] of [
      ["v1/configmaps", "app-config"],
      ["apps/v1/deployments", "web"],
      ["rbac.authorization.k8s.io/v1/clusterroles", "system:node"],
    ] as const) {
      expect(parseObjectTarget(objectInspectorTarget(gvr, name))).toEqual({ gvr, name });
    }
  });

  it("rejects malformed targets", () => {
    for (const t of ["", "pod/x", "obj/", "obj/v1/pods@", "obj/v1/pods", "obj/nope@x", "obj/v1/pods@a/b", "obj/v1/pods@a@b", "obj/v1/pods@a\u0007b", `obj/v1/pods@${"a".repeat(254)}`]) {
      expect(parseObjectTarget(t), t).toBeNull();
    }
  });
});

describe("objectRefOf", () => {
  it("namespaced object -> ResourceRef with namespace", () => {
    expect(objectRefOf({ namespace: "checkout", target: "obj/apps/v1/deployments@web" })).toEqual({
      group: "apps",
      version: "v1",
      resource: "deployments",
      namespace: "checkout",
      name: "web",
    });
  });

  it("cluster-scoped ('*') -> namespace null; core group is empty string", () => {
    expect(objectRefOf({ namespace: "*", target: "obj/v1/nodes@node-a" })).toEqual({
      group: "",
      version: "v1",
      resource: "nodes",
      namespace: null,
      name: "node-a",
    });
  });

  it("invalid target -> null", () => {
    expect(objectRefOf({ namespace: "checkout", target: "pod/x" })).toBeNull();
  });
});

describe("overviewRows", () => {
  it("pairs non-null cells with column names, skipping the name column", () => {
    const rows = overviewRows([col("Name", "name"), col("Ready"), col("Age"), col("Node")], {
      cells: ["web", "2/2", null, "node-a"],
    });
    expect(rows).toEqual([
      { label: "Ready", value: "2/2" },
      { label: "Node", value: "node-a" },
    ]);
  });

  it("sanitizes control characters and caps long values", () => {
    const [a, b] = overviewRows([col("A"), col("B")], { cells: ["x\u001b[31my\u0007", "z".repeat(OVERVIEW_VALUE_MAX + 50)] });
    expect([...a.value].every((ch) => ch.charCodeAt(0) > 0x1f && ch.charCodeAt(0) !== 0x7f)).toBe(true);
    expect(b.value.length).toBeLessThanOrEqual(OVERVIEW_VALUE_MAX + 3);
    expect(b.value.endsWith("...")).toBe(true);
  });

  it("tolerates a length mismatch (pairs up to the shorter)", () => {
    expect(overviewRows([col("A"), col("B")], { cells: ["1"] })).toEqual([{ label: "A", value: "1" }]);
    expect(overviewRows([col("A")], { cells: ["1", "2"] })).toEqual([{ label: "A", value: "1" }]);
  });
});
