/**
 * CS-44 (44-2) acceptance — join Warning events to pods (design.md section 6).
 * Planner-owned, READ-ONLY for implementers. RED until 44-2 (stub throws).
 */
import { describe, expect, it } from "vitest";
import { podWarnings } from "./podWarnings";

const COLS = [{ name: "Last Seen" }, { name: "Type" }, { name: "Reason" }, { name: "Object" }, { name: "Message" }];
const ev = (ns: string | null, type: string, reason: string, object: string, message: string, name = "ev.1") => ({
  namespace: ns,
  name,
  cells: ["2m", type, reason, object, message],
});

describe("podWarnings", () => {
  it("maps a Warning event on pod/<name> to `${namespace}/${pod}`", () => {
    const m = podWarnings(COLS, [ev("shop", "Warning", "BackOff", "pod/api-1", "Back-off restarting failed container")]);
    expect(m.get("shop/api-1")).toEqual({ reason: "BackOff", message: "Back-off restarting failed container", count: 1 });
  });

  it("several events for one pod: count, and the FIRST row in input order wins", () => {
    const m = podWarnings(COLS, [
      ev("shop", "Warning", "BackOff", "pod/api-1", "newest", "e1"),
      ev("shop", "Warning", "Failed", "pod/api-1", "older", "e2"),
    ]);
    expect(m.get("shop/api-1")).toEqual({ reason: "BackOff", message: "newest", count: 2 });
  });

  it("same pod name in two namespaces stays separate", () => {
    const m = podWarnings(COLS, [
      ev("a", "Warning", "BackOff", "pod/api-1", "x"),
      ev("b", "Warning", "Failed", "pod/api-1", "y"),
    ]);
    expect(m.get("a/api-1")?.reason).toBe("BackOff");
    expect(m.get("b/api-1")?.reason).toBe("Failed");
  });

  it("ignores Normal events, non-pod objects, null namespace and null cells", () => {
    const m = podWarnings(COLS, [
      ev("shop", "Normal", "Pulled", "pod/api-1", "ok"),
      ev("shop", "Warning", "FailedScheduling", "node/n1", "no"),
      ev("shop", "Warning", "Unhealthy", "deployment/web", "no"),
      ev(null, "Warning", "BackOff", "pod/api-2", "cluster-scoped row"),
      { namespace: "shop", name: "e", cells: ["2m", "Warning", null, "pod/api-3", null] },
    ]);
    expect([...m.keys()]).toEqual([]);
  });

  it("a missing column or empty input gives an empty map and never throws", () => {
    expect(podWarnings([{ name: "Type" }], [{ namespace: "a", name: "e", cells: ["Warning"] }]).size).toBe(0);
    expect(podWarnings(COLS, []).size).toBe(0);
    expect(podWarnings([], []).size).toBe(0);
  });

  it("cluster text is returned verbatim (no trimming/HTML handling here)", () => {
    const m = podWarnings(COLS, [ev("shop", "Warning", "BackOff", "pod/api-1", "<b>x</b>")]);
    expect(m.get("shop/api-1")?.message).toBe("<b>x</b>");
  });
});
