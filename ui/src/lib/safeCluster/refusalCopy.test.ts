/** CS-37 37-3b acceptance: refusal + terminal notice copy. RED until 37-3b. */
import { describe, expect, it } from "vitest";
import { refusalText, terminalClosedNotice } from "./refusalCopy";

describe("refusalText", () => {
  it("flagged", () => {
    expect(refusalText("gke_acme_asia_prod-1", "flagged")).toBe(
      "Refused: gke_acme_asia_prod-1 is a safe cluster (read-only). Nothing was sent to the cluster.",
    );
  });
  it("invalid config and unavailable state still say nothing was sent", () => {
    for (const r of ["configInvalid", "unavailable"] as const) {
      const t = refusalText("dev-local", r);
      expect(t).toMatch(/^Refused: dev-local /);
      expect(t).toMatch(/Nothing was sent to the cluster\.$/);
      expect(t).not.toBe(refusalText("dev-local", "flagged"));
    }
  });
  it("cuts absurd names and strips control characters", () => {
    const t = refusalText(`a\u0007b${"x".repeat(400)}`, "flagged");
    expect(t.includes("\u0007")).toBe(false);
    expect(t.length).toBeLessThanOrEqual(400);
  });
});

describe("terminalClosedNotice", () => {
  it("frozen copy", () => {
    expect(terminalClosedNotice("gke_acme_asia_prod-1")).toBe(
      "Terminal closed: gke_acme_asia_prod-1 is now a safe cluster (read-only). Pod shells for this cluster were closed too.",
    );
  });
});
