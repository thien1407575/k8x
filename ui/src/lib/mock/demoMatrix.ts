/**
 * CS-54 D2/D5 — the demo's SERVED tables and documents: the pinned
 * `demoTable`/DOCS rows stay first and unedited, and this module overlays
 *   - the kind matrix (degraded Deployment, cordoned Node `node-c`, failing
 *     Certificate `pay-tls`, Ingress `checkout-web`, Jobs owned by a CronJob,
 *     Warning events, the ServiceAccounts the pods use),
 *   - the pod model (`demoPods.ts`) for `v1/pods`,
 *   - Age correction: a row whose `createdAt` disagrees with its Age cell
 *     gets `createdAt` derived from the cell (the pinned rows say "12d" but
 *     carry a 2-day `createdAt`).
 * Everything is anchored at `DEMO_ANCHOR`; only `api.ts` rebases it (D2).
 * Mockup names are used verbatim (`payments-gateway`, `pay-tls`, `node-c`,
 * `payments-reader`, `payments-reader-binding`, `checkout-web`). Fake data
 * only; never calls `Date.now()`.
 */
import type { KubeEvent_Serialize, ResourceEvents_Serialize, TableRow_Serialize } from "../bindings";
import { demoEvents, demoTable } from "./demo";
import { APPS_DOCS } from "./demoApps";
import { BATCH_DOCS } from "./demoBatch";
import { CERTMANAGER_DOCS } from "./demoCertManager";
import { CORE_DOCS } from "./demoCore";
import { demoPodDoc, demoPodEvents, demoPodTableRows, findDemoPod } from "./demoPods";
import { NETWORK_DOCS } from "./demoNetwork";
import { RBAC_DOCS } from "./demoRbac";
import { ageText, DEMO_ANCHOR, desiredCount, isoAgo, readyCount, row, type DemoDoc, type DemoTable } from "./demoShared";
import { STORAGE_DOCS } from "./demoStorage";

const D = 86400;

const DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  ...CORE_DOCS,
  ...APPS_DOCS,
  ...BATCH_DOCS,
  ...NETWORK_DOCS,
  ...STORAGE_DOCS,
  ...RBAC_DOCS,
  ...CERTMANAGER_DOCS,
};

const OLD_GATEWAY_POD = "payments-gateway-6f8b9c7d5-k2m4n";
const NEW_GATEWAY_POD = "payments-gateway-7d9f6-2xkq8";

function ev(name: string, ns: string, uid: string, type: string, reason: string, object: string, message: string, ageSecs: number): TableRow_Serialize {
  return row(name, ns, uid, [name, type, reason, object, message, ageText(ageSecs)], ageSecs);
}

/** Rows the matrix replaces (same name + namespace) or appends, per gvr. */
const ADDS: Readonly<Record<string, readonly TableRow_Serialize[]>> = {
  "apps/v1/deployments": [
    row("payments-gateway", "payments", "demo-deploy-3", ["payments-gateway", "1/3", "3", "1", "3h", "gateway", "acme/payments-gateway:1.4.0"], 3 * 3600),
  ],
  "batch/v1/jobs": [
    row("nightly-report-28841200", "payments", "demo-job-3", ["nightly-report-28841200", "1/1", "41s", "8h"], 8 * 3600),
    row("nightly-report-28841100", "payments", "demo-job-4", ["nightly-report-28841100", "0/1", "3m", ageText(32 * 3600)], 32 * 3600),
  ],
  "networking.k8s.io/v1/ingresses": [
    row("checkout-web", "checkout", "demo-ing-3", ["checkout-web", "nginx", "shop.example.com,www.example.com", "10.0.0.50", "80, 443", "12d"], 12 * D),
  ],
  "cert-manager.io/v1/certificates": [
    row("pay-tls", "payments", "demo-cert-pay", ["pay-tls", "False", "pay-tls", "letsencrypt", "Issuing certificate failed: order is invalid", "3d"], 3 * D),
  ],
  "v1/nodes": [
    row("node-c", null, "demo-node-3", ["node-c", "Ready,SchedulingDisabled", "<none>", "40d", "v1.33.12", "10.0.0.13"], 40 * D),
  ],
  "v1/serviceaccounts": [
    row("checkout-api", "checkout", "demo-sa-4", ["checkout-api", "0", "12d"], 12 * D),
    row("payments-gateway", "payments", "demo-sa-5", ["payments-gateway", "0", "3h"], 3 * 3600),
  ],
  "v1/events": [
    ev("payments-gateway.18f2b01", "payments", "demo-ev-5", "Warning", "ProgressDeadlineExceeded", "deployment/payments-gateway", 'ReplicaSet "payments-gateway-7d9f6" has timed out progressing.', 600),
    ev("payments-gateway-7d9f6-h4m2c.18f2b02", "payments", "demo-ev-6", "Warning", "BackOff", "pod/payments-gateway-7d9f6-h4m2c", "Back-off restarting failed container gateway in pod payments-gateway-7d9f6-h4m2c_payments", 60),
    ev("payments-db.18f2b03", "payments", "demo-ev-7", "Warning", "FailedMount", "statefulset/payments-db", 'MountVolume.SetUp failed for volume "data": timed out waiting for the condition', 6 * 3600),
  ],
};

function renamed(r: TableRow_Serialize): TableRow_Serialize {
  const fix = (s: string): string => s.replaceAll(OLD_GATEWAY_POD, NEW_GATEWAY_POD);
  return { ...r, name: fix(r.name), cells: r.cells.map((c) => (c === null ? null : fix(c))) };
}

function ageSecsOf(cell: string | null): number | null {
  const m = /^(\d+)([smhd])$/.exec(cell ?? "");
  if (m === null) return null;
  const unit = { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as "s" | "m" | "h" | "d"];
  return Number(m[1]) * unit;
}

/** Make `createdAt` agree with the Age cell (cell wins; both are anchor-based). */
function fixAge(rows: TableRow_Serialize[], ageCol: number): TableRow_Serialize[] {
  const anchor = Date.parse(DEMO_ANCHOR);
  return rows.map((r) => {
    const cellSecs = ageSecsOf(r.cells[ageCol] ?? null);
    if (cellSecs === null || r.createdAt === null) return r;
    const real = Math.max(0, Math.round((anchor - Date.parse(r.createdAt)) / 1000));
    return ageText(real) === r.cells[ageCol] ? r : { ...r, createdAt: isoAgo(cellSecs) };
  });
}

/**
 * The table the demo SERVES for a gvr (anchor-based; `api.ts` rebases it):
 * pinned rows first, matrix rows replaced/appended, pods from the model, Age
 * corrected. `null` for a gvr outside the demo.
 */
export function demoServedTable(gvr: string): DemoTable | null {
  const base = demoTable(gvr);
  if (base === null) return null;
  let rows: TableRow_Serialize[] = gvr === "v1/pods" ? demoPodTableRows() : base.rows;
  if (gvr === "v1/events") rows = rows.map(renamed);
  for (const add of ADDS[gvr] ?? []) {
    const i = rows.findIndex((r) => r.name === add.name && r.namespace === add.namespace);
    if (i >= 0) rows = rows.map((r, j) => (j === i ? structuredClone(add) : r));
    else rows = [...rows, structuredClone(add)];
  }
  const ageCol = base.columns.findIndex((c) => c.name === "Age");
  return { columns: base.columns, rows: ageCol < 0 ? rows : fixAge(rows, ageCol) };
}

function rec(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

function patchDeployment(r: TableRow_Serialize, doc: DemoDoc): DemoDoc {
  const ready = readyCount(r.cells[1]);
  const desired = desiredCount(r.cells[1]);
  if (ready >= desired) return doc;
  return {
    ...doc,
    status: {
      ...rec(doc.status),
      unavailableReplicas: desired - ready,
      conditions: [
        { type: "Available", status: "False", reason: "MinimumReplicasUnavailable", message: "Deployment does not have minimum availability." },
        { type: "Progressing", status: "False", reason: "ProgressDeadlineExceeded", message: `ReplicaSet "${r.name}" has timed out progressing.` },
      ],
    },
  };
}

const NODE_CAPACITY: Readonly<Record<string, { cpu: string; memory: string }>> = {
  "node-c": { cpu: "8", memory: "16Gi" },
};

function patchNode(r: TableRow_Serialize, doc: DemoDoc): DemoDoc {
  const cordoned = (r.cells[1] ?? "").includes("SchedulingDisabled");
  const spec = rec(doc.spec);
  const taints = Array.isArray(spec.taints) ? spec.taints : [];
  const cap = NODE_CAPACITY[r.name] ?? { cpu: "4", memory: "8Gi" };
  const status = rec(doc.status);
  return {
    ...doc,
    spec: {
      ...spec,
      ...(cordoned ? { unschedulable: true, taints: [...taints, { key: "node.kubernetes.io/unschedulable", effect: "NoSchedule" }] } : {}),
    },
    status: {
      ...status,
      conditions: [
        { type: "Ready", status: "True", reason: "KubeletReady", message: "kubelet is posting ready status" },
        { type: "MemoryPressure", status: "False", reason: "KubeletHasSufficientMemory", message: "kubelet has sufficient memory available" },
        { type: "DiskPressure", status: "False", reason: "KubeletHasNoDiskPressure", message: "kubelet has no disk pressure" },
        { type: "PIDPressure", status: "False", reason: "KubeletHasSufficientPID", message: "kubelet has sufficient PID available" },
      ],
      capacity: { ...rec(status.capacity), cpu: cap.cpu, memory: cap.memory },
      allocatable: { ...rec(status.allocatable), cpu: cap.cpu === "8" ? "7800m" : "3800m", memory: cap.memory === "16Gi" ? "15Gi" : "7Gi" },
    },
  };
}

function patchCertificate(r: TableRow_Serialize, doc: DemoDoc): DemoDoc {
  const status = rec(doc.status);
  const failing = r.cells[1] === "False";
  const conditions = Array.isArray(status.conditions) ? status.conditions.map(rec) : [];
  return {
    ...doc,
    status: {
      ...status,
      conditions: conditions.map((c) => (failing ? { ...c, reason: "Failed" } : c)),
      notAfter: isoAgo(failing ? -5 * D : -60 * D),
      renewalTime: isoAgo(failing ? -2 * D : -45 * D),
    },
  };
}

function patchJob(r: TableRow_Serialize, doc: DemoDoc): DemoDoc {
  const cron = /^(nightly-report|cleanup)-\d+$/.exec(r.name);
  const failed = (r.cells[1] ?? "").startsWith("0/");
  const meta = rec(doc.metadata);
  return {
    ...doc,
    metadata: cron
      ? { ...meta, ownerReferences: [{ apiVersion: "batch/v1", kind: "CronJob", name: cron[1], uid: `demo-owner-${cron[1]}`, controller: true }] }
      : meta,
    status: failed
      ? { failed: 3, conditions: [{ type: "Failed", status: "True", reason: "BackoffLimitExceeded", message: "Job has reached the specified backoff limit" }] }
      : doc.status,
  };
}

function patchIngress(r: TableRow_Serialize, doc: DemoDoc): DemoDoc {
  if (r.name !== "checkout-web") return doc;
  const backend = (name: string): DemoDoc => ({ service: { name, port: { number: 8080 } } });
  return {
    ...doc,
    spec: {
      ingressClassName: "nginx",
      rules: [
        {
          host: "shop.example.com",
          http: {
            paths: [
              { path: "/", pathType: "Prefix", backend: backend("checkout-api") },
              { path: "/cart", pathType: "Prefix", backend: backend("cart-svc") },
            ],
          },
        },
        { host: "www.example.com", http: { paths: [{ path: "/", pathType: "Prefix", backend: backend("checkout-api") }] } },
      ],
    },
  };
}

function patchRoleBinding(r: TableRow_Serialize, doc: DemoDoc): DemoDoc {
  if (r.name !== "payments-reader-binding" || r.namespace === null) return doc;
  return {
    ...doc,
    subjects: [
      { kind: "ServiceAccount", name: "payments-gateway", namespace: r.namespace },
      { kind: "ServiceAccount", name: "payments-worker", namespace: r.namespace },
    ],
  };
}

function patchEvent(r: TableRow_Serialize, doc: DemoDoc): DemoDoc {
  const counts: Readonly<Record<string, number>> = { ProgressDeadlineExceeded: 14, BackOff: 52 };
  const count = counts[r.cells[2] ?? ""];
  return count !== undefined && r.name.startsWith("payments-gateway") ? { ...doc, count } : doc;
}

/**
 * Manifest BODY (no apiVersion/kind) of a served row, anchor-based: the pinned
 * builder's output with the matrix patches and, for pods, the model's document.
 * `null` when the gvr has no demo builder. Build it from a row returned by
 * `demoServedTable` (never from an already-rebased row).
 */
export function demoServedDoc(gvr: string, r: TableRow_Serialize): DemoDoc | null {
  if (!Object.hasOwn(DOCS, gvr)) return null;
  const body = DOCS[gvr](r);
  switch (gvr) {
    case "v1/pods": {
      const pod = r.namespace === null ? undefined : findDemoPod(r.namespace, r.name);
      return pod === undefined ? body : demoPodDoc(pod, body);
    }
    case "apps/v1/deployments":
      return patchDeployment(r, body);
    case "v1/nodes":
      return patchNode(r, body);
    case "cert-manager.io/v1/certificates":
      return patchCertificate(r, body);
    case "batch/v1/jobs":
      return patchJob(r, body);
    case "networking.k8s.io/v1/ingresses":
      return patchIngress(r, body);
    case "rbac.authorization.k8s.io/v1/rolebindings":
      return patchRoleBinding(r, body);
    case "v1/events":
      return patchEvent(r, body);
    default:
      return body;
  }
}

/**
 * Events of one demo object (anchor-based; the adapter rebases `firstSeen` /
 * `lastSeen`). Pods come from the model, the degraded Deployment gets its
 * Warning, everything else is the pinned `demoEvents` recipe.
 */
export function demoServedEvents(namespace: string, kind: string, name: string): ResourceEvents_Serialize {
  if (kind === "Pod") {
    const podEvents = demoPodEvents(namespace, name);
    if (podEvents !== null) return podEvents;
  }
  const base = demoEvents(namespace, kind, name);
  if (kind === "Deployment" && namespace === "payments" && name === "payments-gateway") {
    const warning: KubeEvent_Serialize = {
      type: "Warning",
      reason: "ProgressDeadlineExceeded",
      message: 'ReplicaSet "payments-gateway-7d9f6" has timed out progressing.',
      count: 14,
      source: "deployment-controller",
      fieldPath: null,
      firstSeen: isoAgo(3 * 3600),
      lastSeen: isoAgo(600),
      ageSecs: 600,
      firstAgeSecs: 3 * 3600,
    };
    return { events: [warning, ...base.events.filter((e) => e.reason !== "ProgressDeadlineExceeded")], truncated: false };
  }
  return base;
}
