/**
 * CS-47 [red] — workload health (design.md §2). Fails today: the stub throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import { workloadHealthOf, workloadKindOf } from "./health";

const cond = (type: string, status: string, reason?: string) => ({ type, status, ...(reason ? { reason } : {}) });

describe("workloadKindOf", () => {
  it.each([
    ["apps/v1/deployments", "Deployment"],
    ["apps/v1/daemonsets", "DaemonSet"],
    ["apps/v1/statefulsets", "StatefulSet"],
    ["batch/v1/jobs", "Job"],
    ["batch/v1/cronjobs", "CronJob"],
  ])("%s -> %s", (gvr, kind) => expect(workloadKindOf(gvr)).toBe(kind));

  it("returns null for every other gvr (incl. a CRD named deployments)", () => {
    expect(workloadKindOf("v1/pods")).toBeNull();
    expect(workloadKindOf("apps/v1/replicasets")).toBeNull();
    expect(workloadKindOf("example.io/v1/deployments")).toBeNull();
  });
});

describe("workloadHealthOf — Deployment", () => {
  it("1/3 ready with ProgressDeadlineExceeded is Degraded (warn) and names the reason", () => {
    const h = workloadHealthOf("Deployment", {
      spec: { replicas: 3 },
      status: { readyReplicas: 1, updatedReplicas: 3, conditions: [cond("Progressing", "False", "ProgressDeadlineExceeded")] },
    });
    expect(h.tone).toBe("warn");
    expect(h.label).toBe("Degraded");
    expect(h.reasons.join(" ")).toContain("ProgressDeadlineExceeded");
  });

  it("0 ready of 2 desired is Unavailable (err)", () => {
    const h = workloadHealthOf("Deployment", { spec: { replicas: 2 }, status: {} });
    expect([h.tone, h.label]).toEqual(["err", "Unavailable"]);
  });

  it("2/2 ready is Healthy (ok) with no reasons", () => {
    const h = workloadHealthOf("Deployment", { spec: { replicas: 2 }, status: { readyReplicas: 2, updatedReplicas: 2, conditions: [cond("Available", "True")] } });
    expect([h.tone, h.label, h.reasons.length]).toEqual(["ok", "Healthy", 0]);
  });

  it("missing spec.replicas defaults to 1 (kubernetes default), not 0", () => {
    expect(workloadHealthOf("Deployment", { status: { readyReplicas: 1, updatedReplicas: 1 } }).label).toBe("Healthy");
    expect(workloadHealthOf("Deployment", { status: {} }).label).toBe("Unavailable");
  });

  it("spec.replicas 0 is muted Scaled to 0", () => {
    const h = workloadHealthOf("Deployment", { spec: { replicas: 0 }, status: {} });
    expect([h.tone, h.label]).toEqual(["muted", "Scaled to 0"]);
  });

  it("a rollout in flight (updated < desired, all ready) is info Updating", () => {
    const h = workloadHealthOf("Deployment", { spec: { replicas: 3 }, status: { readyReplicas: 3, updatedReplicas: 1 } });
    expect([h.tone, h.label]).toEqual(["info", "Updating"]);
  });

  it("Warning events escalate Healthy to warn 'Warnings' but never soften Unavailable", () => {
    const healthy = { spec: { replicas: 2 }, status: { readyReplicas: 2, updatedReplicas: 2 } };
    const w = { count: 2, reason: "BackOff" };
    const a = workloadHealthOf("Deployment", healthy, { warnings: w });
    expect([a.tone, a.label]).toEqual(["warn", "Warnings"]);
    expect(a.reasons.join(" ")).toContain("BackOff");
    const down = workloadHealthOf("Deployment", { spec: { replicas: 2 }, status: {} }, { warnings: w });
    expect([down.tone, down.label]).toEqual(["err", "Unavailable"]);
  });

  it("hostile shapes never throw", () => {
    expect(() => workloadHealthOf("Deployment", { spec: "x", status: [1], metadata: null })).not.toThrow();
    expect(() => workloadHealthOf("Deployment", { spec: { replicas: "3" }, status: { readyReplicas: {}, conditions: "no" } })).not.toThrow();
  });
});

describe("workloadHealthOf — DaemonSet / StatefulSet", () => {
  it("DaemonSet 1 of 2 ready is Degraded; 0 of 2 Unavailable; 2/2 Healthy; desired 0 muted No nodes", () => {
    const ds = (ready: number, desired: number) => ({ status: { numberReady: ready, desiredNumberScheduled: desired } });
    expect(workloadHealthOf("DaemonSet", ds(1, 2)).label).toBe("Degraded");
    expect(workloadHealthOf("DaemonSet", ds(0, 2)).label).toBe("Unavailable");
    expect(workloadHealthOf("DaemonSet", ds(2, 2)).label).toBe("Healthy");
    const none = workloadHealthOf("DaemonSet", ds(0, 0));
    expect([none.tone, none.label]).toEqual(["muted", "No nodes"]);
  });

  it("DaemonSet numberMisscheduled > 0 is Degraded even when all desired pods are ready", () => {
    const h = workloadHealthOf("DaemonSet", { status: { numberReady: 2, desiredNumberScheduled: 2, numberMisscheduled: 1 } });
    expect(h.label).toBe("Degraded");
  });

  it("StatefulSet follows spec.replicas vs status.readyReplicas", () => {
    expect(workloadHealthOf("StatefulSet", { spec: { replicas: 3 }, status: { readyReplicas: 2 } }).label).toBe("Degraded");
    expect(workloadHealthOf("StatefulSet", { spec: { replicas: 3 }, status: {} }).label).toBe("Unavailable");
    expect(workloadHealthOf("StatefulSet", { spec: { replicas: 3 }, status: { readyReplicas: 3 } }).label).toBe("Healthy");
  });
});

describe("workloadHealthOf — Job / CronJob", () => {
  it("Job: Failed=True is err Failed with the reason; Complete=True is ok Complete", () => {
    const failed = workloadHealthOf("Job", { status: { conditions: [cond("Failed", "True", "BackoffLimitExceeded")] } });
    expect([failed.tone, failed.label]).toEqual(["err", "Failed"]);
    expect(failed.reasons.join(" ")).toContain("BackoffLimitExceeded");
    const done = workloadHealthOf("Job", { status: { succeeded: 1, conditions: [cond("Complete", "True")] } });
    expect([done.tone, done.label]).toEqual(["ok", "Complete"]);
  });

  it("Job: active pods are info Running; active with earlier failures is warn Retrying; spec.suspend is muted Suspended", () => {
    expect(workloadHealthOf("Job", { status: { active: 1 } })).toMatchObject({ tone: "info", label: "Running" });
    expect(workloadHealthOf("Job", { status: { active: 1, failed: 2 } })).toMatchObject({ tone: "warn", label: "Retrying" });
    expect(workloadHealthOf("Job", { spec: { suspend: true }, status: {} })).toMatchObject({ tone: "muted", label: "Suspended" });
  });

  it("CronJob: suspend is muted Suspended; otherwise ok Active; a failed last child warns", () => {
    expect(workloadHealthOf("CronJob", { spec: { suspend: true } })).toMatchObject({ tone: "muted", label: "Suspended" });
    expect(workloadHealthOf("CronJob", { spec: { schedule: "* * * * *" } })).toMatchObject({ tone: "ok", label: "Active" });
    const last = workloadHealthOf("CronJob", { spec: { schedule: "* * * * *" } }, { lastJobFailed: true });
    expect([last.tone, last.label]).toEqual(["warn", "Last run failed"]);
  });
});
