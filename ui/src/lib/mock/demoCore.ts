/**
 * CS-21-0 web-demo fixtures — core (`v1`) kinds (design.md section 21-0).
 * Superset rule: `nodes` reuses `MOCK_TABLES` verbatim; the pods table is
 * built from `MOCK_PODS` (plus two `payments` rows so the demo spans two
 * namespaces); `configmaps` keeps `MOCK_DEFAULT_COLUMNS` and holds rows
 * OUTSIDE `checkout` — the CS-13a acceptance test pins an empty checkout
 * page for that kind. Fake data only (10.0.x.x / example.com).
 */
import type { TableRow_Serialize } from "../bindings";
import { MOCK_DEFAULT_COLUMNS, MOCK_TABLES } from "../discovery/fixtures";
import { MOCK_PODS } from "../mock-data";
import { SECRET_MASK } from "./demoYaml";
import { ageText, col, DEMO_ANCHOR, isoAgo, meta, readyCount, row, type DemoDoc, type DemoTable } from "./demoShared";

const D = 86400;

/** Extra demo pods in `payments` (MOCK_PODS are all `checkout`). */
const EXTRA_PODS = [
  { name: "payments-gateway-6f8b9c7d5-k2m4n", ready: "1/1", status: "Running", restarts: 0, ageSecs: 3 * 3600, node: "node-eu-1a-2", image: "acme/payments-gateway:1.4.0" },
  { name: "payments-db-0", ready: "2/2", status: "Running", restarts: 0, ageSecs: 40 * D, node: "node-eu-1a-1", image: "acme/payments-db:13.2" },
];

const POD_IMAGES: Readonly<Record<string, string>> = {
  "payments-gateway-6f8b9c7d5-k2m4n": "acme/payments-gateway:1.4.0",
  "payments-db-0": "acme/payments-db:13.2",
};

/** Secret key names per object — values are ALWAYS the backend mask. */
const SECRET_KEYS: Readonly<Record<string, string[]>> = {
  "db-creds": ["username", "password"],
  "checkout-tls": ["tls.crt", "tls.key"],
  "payments-gateway-tls": ["tls.crt", "tls.key"],
};

const podRows: TableRow_Serialize[] = [
  ...MOCK_PODS.map((p, i) =>
    row(p.name, p.namespace, `demo-pod-${i + 1}`, [p.name, p.ready, p.status, String(p.restarts), ageText(p.ageSecs ?? 0)], p.ageSecs ?? 0),
  ),
  ...EXTRA_PODS.map((p, i) =>
    row(p.name, "payments", `demo-pod-x${i + 1}`, [p.name, p.ready, p.status, String(p.restarts), ageText(p.ageSecs)], p.ageSecs),
  ),
];

export const CORE_TABLES: Readonly<Record<string, DemoTable>> = {
  "v1/pods": {
    columns: [col("Name", "string", 0, "name"), col("Ready"), col("Status"), col("Restarts", "integer"), col("Age")],
    rows: podRows,
  },
  "v1/services": {
    columns: [col("Name", "string", 0, "name"), col("Type"), col("Cluster-IP"), col("External-IP"), col("Port(s)"), col("Age")],
    rows: [
      row("checkout-api", "checkout", "demo-svc-1", ["checkout-api", "ClusterIP", "10.0.120.11", "<none>", "8080/TCP", "12d"], 12 * D),
      row("cart-svc", "checkout", "demo-svc-2", ["cart-svc", "ClusterIP", "10.0.120.12", "<none>", "8080/TCP", "2d"], 2 * D),
      row("payments-gateway", "payments", "demo-svc-3", ["payments-gateway", "ClusterIP", "10.0.120.21", "<none>", "8443/TCP", "3h"], 3 * 3600),
    ],
  },
  "v1/configmaps": {
    // CS-13a pins: checkout page = MOCK_DEFAULT_COLUMNS + no rows.
    columns: MOCK_DEFAULT_COLUMNS,
    rows: [
      row("payments-config", "payments", "demo-cm-1", ["payments-config", "5d"], 5 * D),
      row("feature-flags", "default", "demo-cm-2", ["feature-flags", "20d"], 20 * D),
    ],
  },
  "v1/secrets": {
    columns: [col("Name", "string", 0, "name"), col("Type"), col("Data", "integer"), col("Age")],
    rows: [
      row("db-creds", "checkout", "demo-secret-1", ["db-creds", "Opaque", "2", "30d"], 30 * D),
      row("checkout-tls", "checkout", "demo-secret-2", ["checkout-tls", "kubernetes.io/tls", "2", "5d"], 5 * D),
      row("payments-gateway-tls", "payments", "demo-secret-3", ["payments-gateway-tls", "kubernetes.io/tls", "2", "3h"], 3 * 3600),
    ],
  },
  "v1/persistentvolumeclaims": {
    columns: [col("Name", "string", 0, "name"), col("Status"), col("Volume"), col("Capacity"), col("Access Modes"), col("Age")],
    rows: [
      row("checkout-cache", "checkout", "demo-pvc-1", ["checkout-cache", "Bound", "pv-checkout-cache", "5Gi", "RWO", "12d"], 12 * D),
      row("data-payments-db-0", "payments", "demo-pvc-2", ["data-payments-db-0", "Bound", "pv-payments-data", "20Gi", "RWO", "40d"], 40 * D),
    ],
  },
  "v1/persistentvolumes": {
    columns: [col("Name", "string", 0, "name"), col("Capacity"), col("Access Modes"), col("Reclaim Policy"), col("Status"), col("Claim"), col("Age")],
    rows: [
      row("pv-checkout-cache", null, "demo-pv-1", ["pv-checkout-cache", "5Gi", "RWO", "Retain", "Bound", "checkout/checkout-cache", "90d"], 90 * D),
      row("pv-payments-data", null, "demo-pv-2", ["pv-payments-data", "20Gi", "RWO", "Delete", "Bound", "payments/data-payments-db-0", "90d"], 90 * D),
    ],
  },
  "v1/serviceaccounts": {
    columns: [col("Name", "string", 0, "name"), col("Secrets", "integer"), col("Age")],
    rows: [
      row("default", "checkout", "demo-sa-1", ["default", "0", "90d"], 90 * D),
      row("default", "payments", "demo-sa-2", ["default", "0", "90d"], 90 * D),
      row("payments-worker", "payments", "demo-sa-3", ["payments-worker", "1", "40d"], 40 * D),
    ],
  },
  "v1/nodes": MOCK_TABLES["v1/nodes"],
  "v1/namespaces": {
    columns: [col("Name", "string", 0, "name"), col("Status"), col("Age")],
    rows: [
      row("checkout", null, "demo-ns-1", ["checkout", "Active", "90d"], 90 * D),
      row("payments", null, "demo-ns-2", ["payments", "Active", "40d"], 40 * D),
      row("default", null, "demo-ns-3", ["default", "Active", "90d"], 90 * D),
      row("kube-system", null, "demo-ns-4", ["kube-system", "Active", "90d"], 90 * D),
    ],
  },
  "v1/events": {
    columns: [col("Name", "string", 0, "name"), col("Type"), col("Reason"), col("Object"), col("Message"), col("Age")],
    rows: [
      row("checkout-api-7d9f8b6c4-x2k9p.18f2a1b", "checkout", "demo-ev-1", ["checkout-api-7d9f8b6c4-x2k9p.18f2a1b", "Warning", "BackOff", "pod/checkout-api-7d9f8b6c4-x2k9p", "Back-off restarting failed container", "14m"], 840),
      row("checkout-api-6b8d7f5c9-q8f2j.18f2a1c", "checkout", "demo-ev-2", ["checkout-api-6b8d7f5c9-q8f2j.18f2a1c", "Normal", "Started", "pod/checkout-api-6b8d7f5c9-q8f2j", "Started container app", "3d"], 3 * D),
      row("payments-gateway-6f8b9c7d5-k2m4n.18f2a1d", "payments", "demo-ev-3", ["payments-gateway-6f8b9c7d5-k2m4n.18f2a1d", "Normal", "Pulled", "pod/payments-gateway-6f8b9c7d5-k2m4n", "Container image already present on machine", "3h"], 3 * 3600),
      row("payments-db-0.18f2a1e", "payments", "demo-ev-4", ["payments-db-0.18f2a1e", "Normal", "SuccessfulCreate", "statefulset/payments-db", "create Pod payments-db-0 successful", "40d"], 40 * D),
    ],
  },
};

const POD_PHASE: Readonly<Record<string, string>> = {
  Running: "Running",
  CrashLoopBackOff: "Running",
  BackOff: "Running",
  Terminating: "Running",
  ContainerCreating: "Pending",
  Pending: "Pending",
  Completed: "Succeeded",
  Evicted: "Failed",
};

const EVENT_KIND: Readonly<Record<string, string>> = {
  pod: "Pod",
  statefulset: "StatefulSet",
  deployment: "Deployment",
  node: "Node",
};

function appName(name: string): string {
  return name.split("-").slice(0, -2).join("-") || name;
}

function portOf(cell: string | null): number {
  const n = Number.parseInt((cell ?? "").split("/")[0] ?? "", 10);
  return Number.isFinite(n) ? n : 80;
}

function podDoc(r: TableRow_Serialize): DemoDoc {
  const mock = MOCK_PODS.find((p) => p.name === r.name);
  const extra = EXTRA_PODS.find((p) => p.name === r.name);
  const node = mock?.node ?? extra?.node ?? null;
  const image = POD_IMAGES[r.name] ?? "acme/checkout:2.14.1";
  const status = r.cells[2] ?? "Running";
  return {
    metadata: meta(r, { labels: { app: appName(r.name) } }),
    spec: {
      ...(node !== null ? { nodeName: node } : {}),
      containers: [{ name: "app", image, resources: { requests: { cpu: "100m", memory: "128Mi" } } }],
    },
    status: {
      phase: POD_PHASE[status] ?? "Running",
      containerStatuses: [{ name: "app", image, restartCount: readyCount(r.cells[3]) }],
    },
  };
}

function serviceDoc(r: TableRow_Serialize): DemoDoc {
  const port = portOf(r.cells[4]);
  return {
    metadata: meta(r, { labels: { app: r.name } }),
    spec: {
      type: r.cells[1] ?? "ClusterIP",
      clusterIP: r.cells[2] ?? "10.0.0.100",
      ports: [{ name: "http", port, targetPort: port, protocol: "TCP" }],
      selector: { app: r.name },
    },
    status: { loadBalancer: {} },
  };
}

function secretDoc(r: TableRow_Serialize): DemoDoc {
  const keys = SECRET_KEYS[r.name] ?? ["token"];
  const data: DemoDoc = {};
  for (const k of keys) data[k] = SECRET_MASK;
  return { metadata: meta(r), type: r.cells[1] ?? "Opaque", data };
}

function pvcDoc(r: TableRow_Serialize): DemoDoc {
  return {
    metadata: meta(r),
    spec: {
      accessModes: ["ReadWriteOnce"],
      resources: { requests: { storage: r.cells[3] ?? "1Gi" } },
      storageClassName: "standard",
      volumeName: r.cells[2] ?? "",
    },
    status: { phase: r.cells[1] ?? "Pending" },
  };
}

function pvDoc(r: TableRow_Serialize): DemoDoc {
  const claim = (r.cells[5] ?? "").split("/");
  return {
    metadata: meta(r),
    spec: {
      capacity: { storage: r.cells[1] ?? "1Gi" },
      accessModes: ["ReadWriteOnce"],
      persistentVolumeReclaimPolicy: r.cells[3] ?? "Retain",
      storageClassName: "standard",
      ...(claim.length === 2 ? { claimRef: { namespace: claim[0], name: claim[1] } } : {}),
    },
    status: { phase: r.cells[4] ?? "Available" },
  };
}

function nodeDoc(r: TableRow_Serialize): DemoDoc {
  const controlPlane = (r.cells[2] ?? "").includes("control-plane");
  return {
    metadata: meta(r, {
      labels: {
        "kubernetes.io/hostname": r.name,
        ...(controlPlane ? { "node-role.kubernetes.io/control-plane": "" } : {}),
      },
    }),
    spec: controlPlane ? { taints: [{ key: "node-role.kubernetes.io/control-plane", effect: "NoSchedule" }] } : {},
    status: {
      conditions: [{ type: "Ready", status: "True", reason: "KubeletReady", message: "kubelet is posting ready status" }],
      addresses: [
        { type: "InternalIP", address: r.cells[5] ?? "10.0.0.10" },
        { type: "Hostname", address: r.name },
      ],
      capacity: { cpu: "4", memory: "8Gi", pods: "110" },
      allocatable: { cpu: "3800m", memory: "7Gi", pods: "110" },
      nodeInfo: {
        kubeletVersion: r.cells[4] ?? "v1.33.12",
        osImage: "Ubuntu 24.04.3 LTS",
        kernelVersion: "6.8.0-60-generic",
        containerRuntimeVersion: "containerd://1.7.27",
        architecture: "amd64",
      },
    },
  };
}

function eventDoc(r: TableRow_Serialize): DemoDoc {
  const obj = (r.cells[3] ?? "").split("/");
  const kind = EVENT_KIND[obj[0] ?? ""] ?? "Pod";
  const ageSecs = Math.max(0, Math.round((Date.parse(DEMO_ANCHOR) - Date.parse(r.createdAt ?? "")) / 1000));
  return {
    metadata: meta(r),
    involvedObject: { kind, namespace: r.namespace, name: obj[1] ?? r.name },
    reason: r.cells[2] ?? "Updated",
    message: r.cells[4] ?? "",
    type: r.cells[1] ?? "Normal",
    count: 1,
    firstTimestamp: isoAgo(ageSecs + 3600),
    lastTimestamp: r.createdAt,
    source: { component: "kubelet" },
  };
}

/** Manifest bodies for the core kinds (apiVersion/kind added by demo.ts). */
export const CORE_DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  "v1/pods": podDoc,
  "v1/services": serviceDoc,
  "v1/configmaps": (r) => ({ metadata: meta(r), data: { mode: "production", "log-level": "info" } }),
  "v1/secrets": secretDoc,
  "v1/persistentvolumeclaims": pvcDoc,
  "v1/persistentvolumes": pvDoc,
  "v1/serviceaccounts": (r) => ({
    metadata: meta(r),
    ...(readyCount(r.cells[1]) > 0 ? { secrets: [{ name: `${r.name}-token-x7k2p` }] } : {}),
  }),
  "v1/nodes": nodeDoc,
  "v1/namespaces": (r) => ({ metadata: meta(r), status: { phase: r.cells[1] ?? "Active" } }),
  "v1/events": eventDoc,
};
