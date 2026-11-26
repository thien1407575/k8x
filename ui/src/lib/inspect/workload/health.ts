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

/** `apps/v1/deployments` → "Deployment" ... ; every other gvr → null. */
export function workloadKindOf(_gvr: string): WorkloadKind | null {
  throw new Error("not implemented (CS-47 slice 47-1)");
}

export function workloadHealthOf(_kind: WorkloadKind, _doc: Record<string, unknown>, _ctx?: HealthContext): WorkloadHealth {
  throw new Error("not implemented (CS-47 slice 47-1)");
}
