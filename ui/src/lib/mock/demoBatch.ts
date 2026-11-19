/**
 * CS-21-0 web-demo fixtures — `batch` kinds (design.md section 21-0).
 * Fake data only; schedules and durations are invented.
 */
import type { TableRow_Serialize } from "../bindings";
import { col, isoAgo, meta, readyCount, row, type DemoDoc, type DemoTable } from "./demoShared";

const D = 86400;

export const BATCH_TABLES: Readonly<Record<string, DemoTable>> = {
  "batch/v1/jobs": {
    columns: [col("Name", "string", 0, "name"), col("Completions"), col("Duration"), col("Age")],
    rows: [
      row("db-migrate", "checkout", "demo-job-1", ["db-migrate", "1/1", "52s", "1h"], 3600),
      row("report-gen", "payments", "demo-job-2", ["report-gen", "1/1", "3m", "2d"], 2 * D),
    ],
  },
  "batch/v1/cronjobs": {
    columns: [col("Name", "string", 0, "name"), col("Schedule"), col("Suspend"), col("Active", "integer"), col("Last Schedule"), col("Age")],
    rows: [
      row("nightly-report", "payments", "demo-cj-1", ["nightly-report", "0 2 * * *", "False", "0", "8h", "40d"], 40 * D),
      row("cleanup", "checkout", "demo-cj-2", ["cleanup", "*/15 * * * *", "False", "1", "12m", "12d"], 12 * D),
    ],
  },
};

function jobDoc(r: TableRow_Serialize): DemoDoc {
  return {
    metadata: meta(r, { labels: { "job-name": r.name } }),
    spec: {
      completions: readyCount(r.cells[1]),
      parallelism: 1,
      backoffLimit: 3,
      template: {
        metadata: { labels: { "job-name": r.name } },
        spec: { restartPolicy: "Never", containers: [{ name: "run", image: "acme/batch-runner:1.0.0", command: ["./run.sh"] }] },
      },
    },
    status: { succeeded: readyCount(r.cells[1]), conditions: [{ type: "Complete", status: "True" }] },
  };
}

function cronJobDoc(r: TableRow_Serialize): DemoDoc {
  return {
    metadata: meta(r),
    spec: {
      schedule: r.cells[1] ?? "0 2 * * *",
      suspend: r.cells[2] === "True",
      concurrencyPolicy: "Forbid",
      successfulJobsHistoryLimit: 3,
      failedJobsHistoryLimit: 1,
      jobTemplate: {
        spec: {
          template: {
            spec: { restartPolicy: "OnFailure", containers: [{ name: "run", image: "acme/batch-runner:1.0.0", command: ["./run.sh"] }] },
          },
        },
      },
    },
    status: { lastScheduleTime: isoAgo(8 * 3600), lastSuccessfulTime: isoAgo(8 * 3600 - 200) },
  };
}

export const BATCH_DOCS: Readonly<Record<string, (r: TableRow_Serialize) => DemoDoc>> = {
  "batch/v1/jobs": jobDoc,
  "batch/v1/cronjobs": cronJobDoc,
};
