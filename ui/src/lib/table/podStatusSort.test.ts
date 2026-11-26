/**
 * CS-55 acceptance tests (slice 55-1) — `comparePodStatus`
 * (openspec/changes/cs-55-pod-status-sort/design.md §2.1). RED until 55-1 fills the stub.
 * Order: tone rank (err, warn, info, ok, neutral) then status text, both reversed for
 * "desc"; then namespace and name ascending in BOTH directions.
 */
import { describe, expect, it } from "vitest";
import { comparePodStatus, type PodStatusKey } from "./podStatusSort";

const p = (status: string, name: string, namespace = "ns"): PodStatusKey => ({ status, name, namespace });
const label = (r: PodStatusKey) => `${r.status}:${r.name}`;
const sorted = (rows: PodStatusKey[], dir: "asc" | "desc") =>
  [...rows].sort((a, b) => comparePodStatus(a, b, dir)).map(label);

const MIXED: PodStatusKey[] = [
  p("Running", "b"),
  p("Completed", "z"),
  p("Pending", "c"),
  p("CrashLoopBackOff", "d"),
  p("Succeeded", "e"),
  p("Running", "a"),
  p("Init:0/1", "f"),
  p("ImagePullBackOff", "g"),
];

describe("comparePodStatus", () => {
  it("asc: err, warn, ok, neutral; text order inside a tone; name breaks ties", () => {
    expect(sorted(MIXED, "asc")).toEqual([
      "CrashLoopBackOff:d",
      "ImagePullBackOff:g",
      "Init:0/1:f",
      "Pending:c",
      "Running:a",
      "Running:b",
      "Succeeded:e",
      "Completed:z",
    ]);
  });

  it("desc: reverses tone and status text, but namespace/name stay ascending", () => {
    expect(sorted(MIXED, "desc")).toEqual([
      "Completed:z",
      "Succeeded:e",
      "Running:a",
      "Running:b",
      "Pending:c",
      "Init:0/1:f",
      "ImagePullBackOff:g",
      "CrashLoopBackOff:d",
    ]);
  });

  it("info sits between warn and ok (Scaling = info)", () => {
    const rows = [p("Running", "r"), p("Scaling", "s"), p("Pending", "w"), p("Failed", "e")];
    expect(sorted(rows, "asc")).toEqual(["Failed:e", "Pending:w", "Scaling:s", "Running:r"]);
  });

  it("same status: namespace first, then name, in both directions; case-folded", () => {
    const rows = [p("Running", "z", "a"), p("Running", "a", "b"), p("Running", "B", "a")];
    const expected = ["Running:B", "Running:z", "Running:a"];
    expect(sorted(rows, "asc")).toEqual(expected);
    expect(sorted(rows, "desc")).toEqual(expected);
  });

  it("a missing namespace sorts as the empty string (first)", () => {
    const rows: PodStatusKey[] = [p("Running", "x", "a"), { status: "Running", name: "y" }];
    expect(sorted(rows, "asc")).toEqual(["Running:y", "Running:x"]);
  });

  it("returns 0 only for equal status text, namespace and name; antisymmetric", () => {
    expect(comparePodStatus(p("Running", "a"), p("Running", "a"), "asc")).toBe(0);
    expect(comparePodStatus(p("Running", "a"), p("running", "A"), "asc")).toBe(0);
    const ab = comparePodStatus(p("Error", "a"), p("Running", "a"), "asc");
    const ba = comparePodStatus(p("Running", "a"), p("Error", "a"), "asc");
    expect(ab).toBeLessThan(0);
    expect(ba).toBeGreaterThan(0);
  });

  it("empty status is neutral and sorts last on asc, first on desc", () => {
    const rows = [p("", "e"), p("Running", "r"), p("Failed", "f")];
    expect(sorted(rows, "asc")).toEqual(["Failed:f", "Running:r", ":e"]);
    expect(sorted(rows, "desc")).toEqual([":e", "Running:r", "Failed:f"]);
  });

  it("own-property tone lookup: a hostile status word is neutral, never an inherited member", () => {
    const rows = [p("__proto__", "h"), p("constructor", "c"), p("Running", "r"), p("Failed", "f")];
    expect(sorted(rows, "asc")).toEqual(["Failed:f", "Running:r", "__proto__:h", "constructor:c"]);
  });

  it("does not mutate its inputs", () => {
    const a = p("Failed", "a");
    const b = p("Running", "b");
    comparePodStatus(a, b, "asc");
    expect(a).toEqual({ status: "Failed", name: "a", namespace: "ns" });
    expect(b).toEqual({ status: "Running", name: "b", namespace: "ns" });
  });
});
