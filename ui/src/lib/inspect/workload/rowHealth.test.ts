/**
 * CS-47 47-1 — list-row health from Table cells only (design.md §7). Implementer-owned.
 */
import { describe, expect, it } from "vitest";
import { rowHealthOf } from "./rowHealth";

const w = { count: 2, reason: "BackOff" };

describe("rowHealthOf — Deployment / StatefulSet (Ready x/y)", () => {
  const cols = ["Name", "Ready", "Up-to-date", "Age"];
  it("maps x/y to Healthy / Degraded / Unavailable / Scaled to 0", () => {
    expect(rowHealthOf("Deployment", cols, ["web", "3/3", "3", "1d"])).toMatchObject({ tone: "ok", label: "Healthy" });
    expect(rowHealthOf("Deployment", cols, ["web", "1/3", "3", "1d"])).toMatchObject({ tone: "warn", label: "Degraded" });
    expect(rowHealthOf("StatefulSet", cols, ["db", "0/3", "3", "1d"])).toMatchObject({ tone: "err", label: "Unavailable" });
    expect(rowHealthOf("Deployment", cols, ["web", "0/0", "0", "1d"])).toMatchObject({ tone: "muted", label: "Scaled to 0" });
  });

  it("matches columns case-insensitively; an event escalates Healthy to Warnings but never softens Unavailable", () => {
    expect(rowHealthOf("Deployment", ["NAME", "ready"], ["web", "2/2"], w)).toMatchObject({ tone: "warn", label: "Warnings" });
    expect(rowHealthOf("Deployment", cols, ["web", "0/2", "0", "1d"], w)).toMatchObject({ tone: "err", label: "Unavailable" });
  });

  it("missing column, null or malformed cell -> null", () => {
    expect(rowHealthOf("Deployment", ["Name"], ["web"])).toBeNull();
    expect(rowHealthOf("Deployment", cols, ["web", null, "3", "1d"])).toBeNull();
    expect(rowHealthOf("Deployment", cols, ["web", "many", "3", "1d"])).toBeNull();
  });
});

describe("rowHealthOf — DaemonSet (Desired / Ready)", () => {
  const cols = ["Name", "Desired", "Current", "Ready"];
  it("maps Desired vs Ready", () => {
    expect(rowHealthOf("DaemonSet", cols, ["a", "3", "3", "3"])).toMatchObject({ label: "Healthy" });
    expect(rowHealthOf("DaemonSet", cols, ["a", "3", "3", "1"])).toMatchObject({ label: "Degraded" });
    expect(rowHealthOf("DaemonSet", cols, ["a", "3", "3", "0"])).toMatchObject({ label: "Unavailable" });
    expect(rowHealthOf("DaemonSet", cols, ["a", "0", "0", "0"])).toMatchObject({ tone: "muted", label: "No nodes" });
  });
  it("missing Ready -> null", () => expect(rowHealthOf("DaemonSet", ["Name", "Desired"], ["a", "3"])).toBeNull());
});

describe("rowHealthOf — Job / CronJob", () => {
  it("Job Status wins; otherwise Completions", () => {
    const cols = ["Name", "Status", "Completions"];
    expect(rowHealthOf("Job", cols, ["j", "Failed", "0/1"])).toMatchObject({ tone: "err", label: "Failed" });
    expect(rowHealthOf("Job", cols, ["j", "Complete", "1/1"])).toMatchObject({ tone: "ok", label: "Complete" });
    expect(rowHealthOf("Job", cols, ["j", "Running", "0/1"])).toMatchObject({ tone: "info", label: "Running" });
    expect(rowHealthOf("Job", ["Name", "Completions"], ["j", "1/1"])).toMatchObject({ label: "Complete" });
    expect(rowHealthOf("Job", ["Name", "Completions"], ["j", "0/1"])).toMatchObject({ label: "Pending" });
    expect(rowHealthOf("Job", ["Name"], ["j"])).toBeNull();
  });

  it("CronJob Suspend True -> Suspended, False -> Active; missing -> null", () => {
    const cols = ["Name", "Schedule", "Suspend"];
    expect(rowHealthOf("CronJob", cols, ["c", "* * * * *", "True"])).toMatchObject({ tone: "muted", label: "Suspended" });
    expect(rowHealthOf("CronJob", cols, ["c", "* * * * *", "False"])).toMatchObject({ tone: "ok", label: "Active" });
    expect(rowHealthOf("CronJob", ["Name"], ["c"])).toBeNull();
  });
});
