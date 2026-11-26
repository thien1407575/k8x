/**
 * CS-55 (slice 55-1, part B) acceptance tests — status chip grouping, OR filter, counts, toggle
 * (openspec/changes/cs-55-pod-status-sort/design.md §2.4, spec.md). RED until 55-1 fills the stub.
 */
import { describe, expect, it } from "vitest";
import {
  STATUS_CHIPS,
  STATUS_CHIP_LABEL,
  applyStatusChips,
  countStatusChips,
  statusChipOf,
  toggleStatusChip,
  type StatusChip,
} from "./statusChips";

describe("STATUS_CHIPS", () => {
  it("is exactly four chips in a fixed order, each with a text label", () => {
    expect([...STATUS_CHIPS]).toEqual(["running", "pending", "failing", "completed"]);
    expect(STATUS_CHIP_LABEL).toEqual({ running: "Running", pending: "Pending", failing: "Failing", completed: "Completed" });
  });
});

describe("statusChipOf", () => {
  const table: Array<[string, StatusChip | null]> = [
    ["Running", "running"],
    ["Pending", "pending"],
    ["ContainerCreating", "pending"],
    ["PodInitializing", "pending"],
    ["Init:0/2", "pending"],
    ["Init:1/3", "pending"],
    ["CrashLoopBackOff", "failing"],
    ["BackOff", "failing"],
    ["Error", "failing"],
    ["ImagePullBackOff", "failing"],
    ["ErrImagePull", "failing"],
    ["OOMKilled", "failing"],
    ["Failed", "failing"],
    ["Evicted", "failing"],
    ["CreateContainerError", "failing"],
    ["CreateContainerConfigError", "failing"], // not in the tone table: caught by the "Error" substring rule
    ["Init:CrashLoopBackOff", "failing"],
    ["Init:Error", "failing"],
    ["Succeeded", "completed"], // real phase text (Rust pod_row)
    ["Completed", "completed"], // fixture / kubectl wording
    ["Complete", "completed"],
    // In no chip, by design.
    ["Terminating", null],
    ["Unknown", null],
    ["", null],
    ["   ", null],
    ["Active", null],
    ["running", null], // case-sensitive, like toneOfStatus
    ["Running-ish", null],
  ];
  it.each(table)("%j → %s", (word, chip) => {
    expect(statusChipOf(word)).toBe(chip);
  });

  it("null and undefined are in no chip", () => {
    expect(statusChipOf(null)).toBeNull();
    expect(statusChipOf(undefined)).toBeNull();
  });

  it("inherited object keys never pick a chip", () => {
    for (const word of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
      expect(statusChipOf(word)).toBeNull();
    }
  });
});

const row = (name: string, status: string) => ({ name, status });
const ROWS = [
  row("a", "Running"),
  row("b", "Pending"),
  row("c", "CrashLoopBackOff"),
  row("d", "Running"),
  row("e", "Succeeded"),
  row("f", "Terminating"),
];

describe("applyStatusChips", () => {
  it("no active chip returns the very same array (no filtering, no copy)", () => {
    expect(applyStatusChips(ROWS, [])).toBe(ROWS);
  });

  it("one chip keeps only its group, in input order", () => {
    expect(applyStatusChips(ROWS, ["running"]).map((r) => r.name)).toEqual(["a", "d"]);
    expect(applyStatusChips(ROWS, ["failing"]).map((r) => r.name)).toEqual(["c"]);
    expect(applyStatusChips(ROWS, ["completed"]).map((r) => r.name)).toEqual(["e"]);
  });

  it("several chips combine with OR and keep input order", () => {
    expect(applyStatusChips(ROWS, ["failing", "pending"]).map((r) => r.name)).toEqual(["b", "c"]);
    expect(applyStatusChips(ROWS, ["completed", "running"]).map((r) => r.name)).toEqual(["a", "d", "e"]);
  });

  it("rows in no chip (Terminating) are hidden while any chip is active", () => {
    const all = applyStatusChips(ROWS, [...STATUS_CHIPS]);
    expect(all.map((r) => r.name)).toEqual(["a", "b", "c", "d", "e"]);
  });

  it("does not mutate its inputs", () => {
    const active: StatusChip[] = ["failing"];
    const rows = [...ROWS];
    applyStatusChips(rows, active);
    expect(rows).toEqual(ROWS);
    expect(active).toEqual(["failing"]);
  });
});

describe("countStatusChips", () => {
  it("counts rows per chip, zeros included, ignoring rows in no chip", () => {
    expect(countStatusChips(ROWS)).toEqual({ running: 2, pending: 1, failing: 1, completed: 1 });
    expect(countStatusChips([])).toEqual({ running: 0, pending: 0, failing: 0, completed: 0 });
    expect(countStatusChips([row("x", "Terminating")])).toEqual({ running: 0, pending: 0, failing: 0, completed: 0 });
  });
});

describe("toggleStatusChip", () => {
  it("adds a missing chip and removes a present one", () => {
    expect(toggleStatusChip([], "failing")).toEqual(["failing"]);
    expect(toggleStatusChip(["failing"], "failing")).toEqual([]);
  });

  it("keeps STATUS_CHIPS order and never duplicates", () => {
    expect(toggleStatusChip(["failing"], "running")).toEqual(["running", "failing"]);
    expect(toggleStatusChip(["completed", "running"], "pending")).toEqual(["running", "pending", "completed"]);
    expect(toggleStatusChip(["running", "failing"], "failing")).toEqual(["running"]);
  });

  it("does not mutate its input", () => {
    const active: StatusChip[] = ["running"];
    toggleStatusChip(active, "failing");
    expect(active).toEqual(["running"]);
  });
});
