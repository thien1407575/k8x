/**
 * CS-21-0 web-demo fixtures — `apps` kinds (design.md section 21-0).
 * Superset rule: the two `MOCK_TABLES["apps/v1/deployments"]` rows stay
 * first, verbatim (CS-13a/CS-16 tests pin them); one `payments` row is added
 * so the demo spans two namespaces. Fake images only (`acme/...`).
 */
import type { TableRow_Serialize } from "../bindings";
import { MOCK_TABLES } from "../discovery/fixtures";
import { col, desiredCount, meta, readyCount, row, type DemoDoc, type DemoTable } from "./demoShared";

const D = 86400;

const MOCK_DEPLOYMENTS = MOCK_TABLES["apps/v1/deployments"];

export const APPS_TABLES: Readonly<Record<string, DemoTable>> = {
  "apps/v1/deployments": {
    columns: MOCK_DEPLOYMENTS.columns,
    rows: [
      ...MOCK_DEPLOYMENTS.rows,
      row("payments-gateway", "payments", "demo-deploy-3", ["payments-gateway", "2/2", "2", "2", "3h", "gateway", "acme/payments-gateway:1.4.0"], 3 * 3600),
    ],
  },
  "apps/v1/statefulsets": {
    columns: [col("Name", "string", 0, "name"), col("Ready"), col("Age"), col("Containers", "string", 1), col("Images", "string", 1)],
    rows: [
      row("checkout-cache", "checkout", "demo-sts-1", ["checkout-cache", "2/2", "12d", "cache", "acme/checkout-cache:1.2.0"], 12 * D),
      row("payments-db", "payments", "demo-sts-2", ["payments-db", "1/1", "40d", "db", "acme/payments-db:13.2"], 40 * D),
    ],
  },
  "apps/v1/daemonsets": {
    columns: [
      col("Name", "string", 0, "name"), col("Desired", "integer"), col("Current", "integer"), col("Ready", "integer"),
      col("Up-to-date", "integer"), col("Available", "integer"), col("Age"), col("Containers", "string", 1), col("Images", "string", 1),
    ],
    rows: [
      row("node-agent", "checkout", "demo-ds-1", ["node-agent", "2", "2", "2", "2", "2", "90d", "agent", "acme/node-agent:0.8.1"], 90 * D),
      row("log-collector", "payments", "demo-ds-2", ["log-collector", "2", "2", "1", "2", "1", "40d", "collector", "acme/log-collector:2.0.3"], 40 * D),
    ],
  },
};

function workloadTemplate(name: string, container: string, image: string): DemoDoc {
  return {
    metadata: { labels: { app: name } },
    spec: { containers: [{ name: container, image, ports: [{ containerPort: 8080 }] }] },
  };
}

function deploymentDoc(r: TableRow_Serialize): DemoDoc {
  const replicas = desiredCount(r.cells[1]);
  const container = r.cells[5] ?? "app";
  const image = r.cells[6] ?? "acme/checkout:2.14.1";
  return {
    metadata: meta(r, { labels: { app: r.name } }),
    spec: {
      replicas,
      selector: { matchLabels: { app: r.name } },
      strategy: { type: "RollingUpdate", rollingUpdate: { maxSurge: "25%", maxUnavailable: "25%" } },
      template: workloadTemplate(r.name, container, image),
    },
    status: {
      replicas,
      readyReplicas: readyCount(r.cells[1]),
      updatedReplicas: readyCount(r.cells[2]),
      availableReplicas: readyCount(r.cells[3]),
      conditions: [
        { type: "Available", status: "True", reason: "MinimumReplicasAvailable" },
        { type: "Progressing", status: "True", reason: "NewReplicaSetAvailable" },
      ],
    },
  };
}

function statefulSetDoc(r: TableRow_Serialize): DemoDoc {
  const replicas = desiredCount(r.cells[1]);
  return {
    metadata: meta(r, { labels: { app: r.name } }),
    spec: {
      replicas,
      serviceName: r.name,
      selector: { matchLabels: { app: r.name } },
      template: workloadTemplate(r.name, r.cells[3] ?? "app", r.cells[4] ?? "acme/checkout:2.14.1"),
      volumeClaimTemplates: [{ metadata: { name: "data" }, spec: { accessModes: ["ReadWriteOnce"], resources: { requests: { storage: "20Gi" } } } }],
    },
    status: { replicas, readyReplicas: readyCount(r.cells[1]), currentReplicas: replicas },
  };
}

function daemonSetDoc(r: TableRow_Serialize): DemoDoc {
  return {
    metadata: meta(r, { labels: { app: r.name } }),
    spec: {
      selector: { matchLabels: { app: r.name } },
      updateStrategy: { type: "RollingUpdate" },
      template: workloadTemplate(r.name, r.cells[7] ?? "app", r.cells[8] ?? "acme/node-agent:0.8.1"),
    },
    status: {
      desiredNumberScheduled: readyCount(r.cells[1]),
      currentNumberScheduled: readyCount(r.cells[2]),
      numberReady: readyCount(r.cells[3]),
      updatedNumberScheduled: readyCount(r.cells[4]),
      numberAvailable: readyCount(r.cells[5]),
    },
  };
}

export const APPS_DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  "apps/v1/deployments": deploymentDoc,
  "apps/v1/statefulsets": statefulSetDoc,
  "apps/v1/daemonsets": daemonSetDoc,
};
