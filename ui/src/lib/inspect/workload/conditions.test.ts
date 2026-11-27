/**
 * CS-47 [red] — rendered conditions (design.md §3). Fails today: the stub throws "not implemented".
 */
import { describe, expect, it } from "vitest";
import { conditionRowsOf } from "./conditions";

const c = (type: string, status: string, extra: Record<string, unknown> = {}) => ({ type, status, ...extra });

describe("conditionRowsOf", () => {
  it("positive types: True is ok / Yes, False is warn / No", () => {
    const rows = conditionRowsOf({ status: { conditions: [c("Available", "True"), c("Complete", "False")] } });
    expect(rows.find((r) => r.type === "Available")).toMatchObject({ state: "Yes", tone: "ok" });
    expect(rows.find((r) => r.type === "Complete")).toMatchObject({ state: "No", tone: "warn" });
  });

  it("negative types: True is err, False is ok (Failed=True must not read as good)", () => {
    const rows = conditionRowsOf({ status: { conditions: [c("Failed", "True"), c("ReplicaFailure", "False")] } });
    expect(rows.find((r) => r.type === "Failed")).toMatchObject({ state: "Yes", tone: "err" });
    expect(rows.find((r) => r.type === "ReplicaFailure")).toMatchObject({ state: "No", tone: "ok" });
  });

  it("Unknown status is muted Unknown; an unrecognised type with True stays neutral (muted)", () => {
    const rows = conditionRowsOf({ status: { conditions: [c("Ready", "Unknown"), c("Custom", "True")] } });
    expect(rows.find((r) => r.type === "Ready")).toMatchObject({ state: "Unknown", tone: "muted" });
    expect(rows.find((r) => r.type === "Custom")).toMatchObject({ state: "Yes", tone: "muted" });
  });

  it("passes reason, message and lastTransitionTime through; absent -> null", () => {
    const [row] = conditionRowsOf({
      status: { conditions: [c("Progressing", "False", { reason: "ProgressDeadlineExceeded", message: "timed out", lastTransitionTime: "2026-11-26T09:56:00Z" })] },
    });
    expect(row).toMatchObject({ reason: "ProgressDeadlineExceeded", message: "timed out", since: "2026-11-26T09:56:00Z" });
    const [bare] = conditionRowsOf({ status: { conditions: [c("Available", "True")] } });
    expect(bare).toMatchObject({ reason: null, message: null, since: null });
  });

  it("sorts worst tone first, then by type", () => {
    const rows = conditionRowsOf({
      status: { conditions: [c("Available", "True"), c("Failed", "True"), c("Progressing", "False"), c("Complete", "True")] },
    });
    expect(rows.map((r) => r.type)).toEqual(["Failed", "Progressing", "Available", "Complete"]);
  });

  it("drops entries without a string type; hostile shapes never throw; no conditions -> []", () => {
    expect(conditionRowsOf({ status: { conditions: [null, 7, { status: "True" }, { type: 5, status: "True" }] } })).toEqual([]);
    expect(conditionRowsOf({ status: "x" })).toEqual([]);
    expect(conditionRowsOf({})).toEqual([]);
  });
});
