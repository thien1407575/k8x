/**
 * CS-21-0 web-demo fixtures — `rbac.authorization.k8s.io` kinds
 * (design.md §21-0). Namespaced roles/bindings span checkout + payments;
 * cluster roles/bindings are cluster-scoped (`namespace: null`).
 */
import type { TableRow_Serialize } from "../bindings";
import { col, meta, row, type DemoDoc, type DemoTable } from "./demoShared";

const D = 86400;

export const RBAC_TABLES: Readonly<Record<string, DemoTable>> = {
  "rbac.authorization.k8s.io/v1/roles": {
    columns: [col("Name", "string", 0, "name"), col("Age")],
    rows: [
      row("checkout-deployer", "checkout", "demo-role-1", ["checkout-deployer", "90d"], 90 * D),
      row("payments-reader", "payments", "demo-role-2", ["payments-reader", "40d"], 40 * D),
    ],
  },
  "rbac.authorization.k8s.io/v1/rolebindings": {
    columns: [col("Name", "string", 0, "name"), col("Role"), col("Age")],
    rows: [
      row("checkout-deployer-binding", "checkout", "demo-rb-1", ["checkout-deployer-binding", "Role/checkout-deployer", "90d"], 90 * D),
      row("payments-reader-binding", "payments", "demo-rb-2", ["payments-reader-binding", "Role/payments-reader", "40d"], 40 * D),
    ],
  },
  "rbac.authorization.k8s.io/v1/clusterroles": {
    columns: [col("Name", "string", 0, "name"), col("Age")],
    rows: [
      row("checkout-deployer", null, "demo-cr-1", ["checkout-deployer", "90d"], 90 * D),
      row("payments-reader", null, "demo-cr-2", ["payments-reader", "40d"], 40 * D),
    ],
  },
  "rbac.authorization.k8s.io/v1/clusterrolebindings": {
    columns: [col("Name", "string", 0, "name"), col("Role"), col("Age")],
    rows: [
      row("checkout-deployer-binding", null, "demo-crb-1", ["checkout-deployer-binding", "ClusterRole/checkout-deployer", "90d"], 90 * D),
      row("payments-reader-binding", null, "demo-crb-2", ["payments-reader-binding", "ClusterRole/payments-reader", "40d"], 40 * D),
    ],
  },
};

const RULES: DemoDoc[] = [
  { apiGroups: [""], resources: ["pods", "configmaps", "services"], verbs: ["get", "list", "watch"] },
  { apiGroups: ["apps"], resources: ["deployments"], verbs: ["get", "list", "watch", "update", "patch"] },
];

function roleDoc(r: TableRow_Serialize): DemoDoc {
  return { metadata: meta(r), rules: RULES };
}

function roleBindingDoc(r: TableRow_Serialize): DemoDoc {
  const role = (r.cells[1] ?? "Role/checkout-deployer").split("/");
  return {
    metadata: meta(r),
    roleRef: { apiGroup: "rbac.authorization.k8s.io", kind: role[0] ?? "Role", name: role[1] ?? r.name },
    subjects: [{ kind: "ServiceAccount", name: `${r.name.replace(/-binding$/, "")}-sa`, namespace: r.namespace ?? "default" }],
  };
}

export const RBAC_DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  "rbac.authorization.k8s.io/v1/roles": roleDoc,
  "rbac.authorization.k8s.io/v1/rolebindings": roleBindingDoc,
  "rbac.authorization.k8s.io/v1/clusterroles": roleDoc,
  "rbac.authorization.k8s.io/v1/clusterrolebindings": roleBindingDoc,
};
