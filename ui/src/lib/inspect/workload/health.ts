/**
 * CS-47 — workload health (FROZEN interface, openspec/changes/cs-47-workload-inspector/design.md §2).
 * Exported names and signatures are frozen; slice 47-1 replaces the bodies only.
 *
 * Pure, no React, no I/O. The document is cluster JSON = untrusted DATA: every read tolerates
 * missing / hostile shapes and never throws. Labels are fixed strings; `reasons` may carry cluster
 * text and MUST be rendered through `displayText`.
 */
import type { BadgeTone } from "../inspectorModel";

export type WorkloadKind = "Deployment" | "DaemonSet" | "StatefulSet" | "Job" | "CronJob";

export type WarningSummary = { count: number; reason: string | null };

export type WorkloadHealth = {
  tone: BadgeTone;
  /** Badge text: Healthy | Degraded | Unavailable | Updating | Scaled to 0 | No nodes | Warnings |
   *  Complete | Failed | Retrying | Running | Pending | Suspended | Active | Last run failed. */
  label: string;
  /** Human reasons, worst first. Empty when Healthy. */
  reasons: readonly string[];
};

export type HealthContext = {
  /** Warning events of the object (and of its owned pods) in the last hour. */
  warnings?: WarningSummary | null;
  /** CronJob only: the newest child Job has a Failed condition. */
  lastJobFailed?: boolean;
};

const KIND_BY_GVR: Readonly<Record<string, WorkloadKind>> = {
  "apps/v1/deployments": "Deployment",
  "apps/v1/daemonsets": "DaemonSet",
  "apps/v1/statefulsets": "StatefulSet",
  "batch/v1/jobs": "Job",
  "batch/v1/cronjobs": "CronJob",
};

/** `apps/v1/deployments` → "Deployment" ... ; every other gvr → null. */
export function workloadKindOf(gvr: string): WorkloadKind | null {
  return Object.prototype.hasOwnProperty.call(KIND_BY_GVR, gvr) ? KIND_BY_GVR[gvr] : null;
}

type Obj = Record<string, unknown>;

const REASON_MAX = 200;

function obj(v: unknown): Obj | null {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : null;
}

function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}

function text(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const t = v.trim();
  return t === "" ? null : t.length > REASON_MAX ? `${t.slice(0, REASON_MAX)}…` : t;
}

type Cond = { status: string; reason: string | null; message: string | null };

/** `status.conditions` by type (first entry of a type wins). */
function conditionsOf(doc: Obj): Map<string, Cond> {
  const out = new Map<string, Cond>();
  const list = obj(doc.status)?.conditions;
  if (!Array.isArray(list)) return out;
  for (const raw of list) {
    const c = obj(raw);
    if (c === null || typeof c.type !== "string" || typeof c.status !== "string") continue;
    if (!out.has(c.type)) out.set(c.type, { status: c.status, reason: text(c.reason), message: text(c.message) });
  }
  return out;
}

function health(tone: BadgeTone, label: string, reasons: string[] = []): WorkloadHealth {
  return { tone, label, reasons };
}

/** Warning escalation: only `ok` / `info` become warn · Warnings; warn/err/muted are never touched. */
export function withWarnings(h: WorkloadHealth, warnings: WarningSummary | null | undefined): WorkloadHealth {
  if (!warnings || warnings.count <= 0) return h;
  if (h.tone !== "ok" && h.tone !== "info") return h;
  const reason = text(warnings.reason);
  const line = `${warnings.count} warning event${warnings.count === 1 ? "" : "s"}${reason ? ` (${reason})` : ""} in the last hour`;
  return health("warn", "Warnings", [...h.reasons, line]);
}

function replicaHealth(kind: "Deployment" | "StatefulSet", doc: Obj, conds: Map<string, Cond>): WorkloadHealth {
  const desired = num(obj(doc.spec)?.replicas) ?? 1;
  const status = obj(doc.status);
  const ready = num(status?.readyReplicas) ?? 0;
  if (desired <= 0) return health("muted", "Scaled to 0");

  const reasons: string[] = [];
  const progressing = conds.get("Progressing");
  if (progressing?.status === "False") {
    reasons.push(`Rollout stuck: ${progressing.reason ?? progressing.message ?? "Progressing=False"}`);
  }
  const failure = conds.get("ReplicaFailure");
  if (failure?.status === "True") reasons.push(`Replica failure: ${failure.reason ?? failure.message ?? "ReplicaFailure"}`);
  const available = conds.get("Available");
  if (available?.status === "False") reasons.push(`Not available: ${available.reason ?? available.message ?? "Available=False"}`);

  if (ready === 0) return health("err", "Unavailable", [`0/${desired} replicas ready`, ...reasons]);
  if (ready < desired) return health("warn", "Degraded", [`${ready}/${desired} replicas ready`, ...reasons]);
  if (reasons.length > 0) return health("warn", "Degraded", reasons);
  if (kind === "Deployment") {
    const updated = num(status?.updatedReplicas);
    if (updated !== null && updated < desired) return health("info", "Updating", [`${updated}/${desired} replicas updated`]);
  }
  return health("ok", "Healthy");
}

function daemonSetHealth(doc: Obj): WorkloadHealth {
  const status = obj(doc.status);
  const desired = num(status?.desiredNumberScheduled) ?? 0;
  const ready = num(status?.numberReady) ?? 0;
  const unavailable = num(status?.numberUnavailable) ?? 0;
  const misscheduled = num(status?.numberMisscheduled) ?? 0;
  if (desired <= 0) return health("muted", "No nodes");
  const reasons: string[] = [];
  if (unavailable > 0) reasons.push(`${unavailable} unavailable`);
  if (misscheduled > 0) reasons.push(`${misscheduled} misscheduled`);
  if (ready === 0) return health("err", "Unavailable", [`0/${desired} pods ready`, ...reasons]);
  if (ready < desired) return health("warn", "Degraded", [`${ready}/${desired} pods ready`, ...reasons]);
  if (reasons.length > 0) return health("warn", "Degraded", reasons);
  return health("ok", "Healthy");
}

function jobHealth(doc: Obj, conds: Map<string, Cond>): WorkloadHealth {
  const failed = conds.get("Failed");
  if (failed?.status === "True") return health("err", "Failed", [failed.reason ?? failed.message ?? "Failed"]);
  if (conds.get("Complete")?.status === "True") return health("ok", "Complete");
  if (obj(doc.spec)?.suspend === true || conds.get("Suspended")?.status === "True") return health("muted", "Suspended");
  const status = obj(doc.status);
  const active = num(status?.active) ?? 0;
  const failedPods = num(status?.failed) ?? 0;
  if (active > 0 && failedPods > 0) return health("warn", "Retrying", [`${failedPods} failed pod${failedPods === 1 ? "" : "s"} so far`]);
  if (active > 0) return health("info", "Running");
  return health("muted", "Pending");
}

export function workloadHealthOf(kind: WorkloadKind, doc: Record<string, unknown>, ctx?: HealthContext): WorkloadHealth {
  const d = obj(doc) ?? {};
  const conds = conditionsOf(d);
  let h: WorkloadHealth;
  switch (kind) {
    case "Deployment":
    case "StatefulSet":
      h = replicaHealth(kind, d, conds);
      break;
    case "DaemonSet":
      h = daemonSetHealth(d);
      break;
    case "Job":
      h = jobHealth(d, conds);
      break;
    case "CronJob":
      h =
        obj(d.spec)?.suspend === true
          ? health("muted", "Suspended")
          : ctx?.lastJobFailed === true
            ? health("warn", "Last run failed", ["The newest job failed"])
            : health("ok", "Active");
      break;
  }
  return withWarnings(h, ctx?.warnings);
}
