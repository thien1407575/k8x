/** CS-37 37-3a acceptance: write gate. RED until 37-3a. */
import { describe, expect, it } from "vitest";
import { SAFE_REASON, writeGate, type WriteAction } from "./writeGate";

const ALL: WriteAction[] = [
  "edit",
  "apply",
  "delete",
  "scale",
  "restart",
  "rollback",
  "cordon",
  "drain",
  "helmMutation",
  "podExec",
  "terminal",
  "bulk",
];

describe("writeGate", () => {
  it("every write action is disabled with the one reason on a safe cluster", () => {
    for (const a of ALL) expect(writeGate(true, a)).toEqual({ disabled: true, reason: SAFE_REASON });
  });
  it("nothing is disabled on a normal cluster", () => {
    for (const a of ALL) expect(writeGate(false, a)).toEqual({ disabled: false });
  });
});
