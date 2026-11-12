/**
 * CS-13a-1 fixtures — mock-mode discovery + server-side tables
 * (openspec/changes/cs-13a-discovery-generic-table/design.md §UI adapter).
 *
 * Planner-owned and READ-ONLY for the implementer (acceptance tests pin
 * them). Kept out of `mock-data.ts` on purpose: CS-08a/CS-17 edit that file
 * in parallel. Fake data only — no real cluster names, hosts or secrets.
 */
import type { ApiResourceInfo, ClusterDiscovery, TableColumn, TableRow_Serialize as TableRow } from "../bindings";

/** Clusters that "are connected" in mock mode (same names as `MOCK_CONTEXTS`). */
export const MOCK_DISCOVERY_CLUSTERS: readonly string[] = ["kind-k8x-test", "prod-eu-west"];

export const MOCK_RESOURCE_NOT_FOUND_HINT =
  "this resource type is not served by the cluster — refresh the resource list (discovery) and retry";

export const MOCK_EXPIRED_HINT = "the list changed since the first page — reload the table";

const ALL = ["get", "list", "watch", "create", "update", "patch", "delete", "deletecollection"];
const READ = ["get", "list", "watch"];

function res(
  group: string,
  version: string,
  resource: string,
  kind: string,
  namespaced: boolean,
  shortNames: string[] = [],
  extra: Partial<ApiResourceInfo> = {},
): ApiResourceInfo {
  return {
    group,
    version,
    resource,
    kind,
    singular: kind.toLowerCase(),
    namespaced,
    verbs: ALL,
    shortNames,
    categories: [],
    preferred: true,
    ...extra,
  };
}

export const MOCK_DISCOVERY: ClusterDiscovery = {
  resources: [
    res("", "v1", "pods", "Pod", true, ["po"], { categories: ["all"] }),
    res("", "v1", "services", "Service", true, ["svc"], { categories: ["all"] }),
    res("", "v1", "namespaces", "Namespace", false, ["ns"]),
    res("", "v1", "nodes", "Node", false, ["no"], { verbs: READ }),
    res("", "v1", "configmaps", "ConfigMap", true, ["cm"]),
    res("", "v1", "secrets", "Secret", true),
    res("", "v1", "bindings", "Binding", true, [], { verbs: ["create"] }),
    res("apps", "v1", "deployments", "Deployment", true, ["deploy"], { categories: ["all"] }),
    res("apps", "v1", "statefulsets", "StatefulSet", true, ["sts"], { categories: ["all"] }),
    res("batch", "v1", "jobs", "Job", true, [], { categories: ["all"] }),
    res("networking.k8s.io", "v1", "ingresses", "Ingress", true, ["ing"]),
    res("cert-manager.io", "v1", "certificates", "Certificate", true, ["cert", "certs"], {
      verbs: READ,
      categories: ["cert-manager"],
    }),
    res("example.io", "v2", "certificates", "Certificate", true, [], { verbs: READ }),
    res("example.io", "v2", "widgets", "Widget", false, ["wd"], { verbs: READ }),
    res("example.io", "v1", "certificates", "Certificate", true, [], { verbs: READ, preferred: false }),
  ],
  staleGroupVersions: [],
  skipped: 0,
  truncated: false,
  fetchedAt: "2026-11-12T10:00:00Z",
};

function col(name: string, type: string, priority = 0, format = ""): TableColumn {
  return { name, type, format, priority, description: `${name} column` };
}

function row(name: string, namespace: string | null, uid: string, cells: Array<string | null>): TableRow {
  return {
    uid,
    name,
    namespace,
    resourceVersion: "1",
    createdAt: "2026-11-10T09:00:00Z",
    cells,
  };
}

/** Default columns for a listable kind without a table fixture. */
export const MOCK_DEFAULT_COLUMNS: TableColumn[] = [col("Name", "string", 0, "name"), col("Age", "string")];

/** Table fixtures keyed by GVR key (`gvrKey`). */
export const MOCK_TABLES: Readonly<Record<string, { columns: TableColumn[]; rows: TableRow[] }>> = {
  "cert-manager.io/v1/certificates": {
    columns: [
      col("Name", "string", 0, "name"),
      col("Ready", "string"),
      col("Secret", "string"),
      col("Issuer", "string", 1),
      col("Status", "string", 1),
      col("Age", "date"),
    ],
    rows: [
      row("checkout-tls", "checkout", "mock-cert-1", [
        "checkout-tls",
        "True",
        "checkout-tls",
        "letsencrypt",
        "Certificate is up to date and has not expired",
        "5d",
      ]),
      row("checkout-api-tls", "checkout", "mock-cert-2", [
        "checkout-api-tls",
        "False",
        "checkout-api-tls",
        "letsencrypt",
        null,
        "2h",
      ]),
      row("payments-tls", "payments", "mock-cert-3", [
        "payments-tls",
        "True",
        "payments-tls",
        "internal-ca",
        "Certificate is up to date and has not expired",
        "40d",
      ]),
    ],
  },
  "apps/v1/deployments": {
    columns: [
      col("Name", "string", 0, "name"),
      col("Ready", "string"),
      col("Up-to-date", "integer"),
      col("Available", "integer"),
      col("Age", "string"),
      col("Containers", "string", 1),
      col("Images", "string", 1),
    ],
    rows: [
      row("checkout-api", "checkout", "mock-deploy-1", ["checkout-api", "3/3", "3", "3", "12d", "api", "acme/checkout:2.14.1"]),
      row("payments", "checkout", "mock-deploy-2", ["payments", "1/2", "2", "1", "3h", "app", "acme/payments:0.9.0"]),
    ],
  },
  "v1/nodes": {
    columns: [
      col("Name", "string", 0, "name"),
      col("Status", "string"),
      col("Roles", "string"),
      col("Age", "string"),
      col("Version", "string"),
      col("Internal-IP", "string", 1),
    ],
    rows: [
      row("node-eu-1a-1", null, "mock-node-1", ["node-eu-1a-1", "Ready", "control-plane", "90d", "v1.33.12", "10.0.0.11"]),
      row("node-eu-1a-2", null, "mock-node-2", ["node-eu-1a-2", "Ready", "<none>", "90d", "v1.33.12", "10.0.0.12"]),
    ],
  },
};
