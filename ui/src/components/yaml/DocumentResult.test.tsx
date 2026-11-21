/**
 * CS-33 slice 33-3c acceptance - `components/yaml/DocumentResult.tsx` (apply result, partial failure).
 * Planner-owned - READ-ONLY for implementers.
 *
 * Contract: `export default function DocumentResult(p: { result: BatchApply }): JSX.Element`
 * Test ids: doc-result (role region/status), doc-result-summary ("3 applied" / "1 applied, 3 failed"),
 * doc-result-row-<index>, doc-result-chip-<index> (data-tone), doc-result-partial (shown iff applied > 0
 * and failed > 0: "No rollback: applied documents stay applied.").
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import DocumentResult from "./DocumentResult";
import resultSource from "./DocumentResult.tsx?raw";
import { APPLY_ALL_OK, APPLY_PARTIAL, applied } from "../../lib/multidoc/fixtures";

describe("DocumentResult", () => {
  it("all applied: summary, chips ok, no partial note", () => {
    render(<DocumentResult result={APPLY_ALL_OK} />);
    expect(screen.getByTestId("doc-result-summary").textContent).toContain("3 applied");
    expect(screen.getByTestId("doc-result-summary").textContent).not.toContain("failed");
    for (const i of [0, 1, 2]) {
      expect(screen.getByTestId(`doc-result-chip-${i}`).getAttribute("data-tone")).toBe("ok");
      expect(screen.getByTestId(`doc-result-chip-${i}`).textContent).toContain("applied");
    }
    expect(screen.queryByTestId("doc-result-partial")).toBeNull();
  });

  it("partial failure: counts, per-document reasons, and the no-rollback note", () => {
    render(<DocumentResult result={APPLY_PARTIAL} />);
    expect(screen.getByTestId("doc-result-summary").textContent).toContain("1 applied, 3 failed");
    expect(screen.getByTestId("doc-result-chip-1").textContent).toContain("failed (");
    expect(screen.getByTestId("doc-result-chip-2").textContent).toContain("conflict (1 field)");
    expect(screen.getByTestId("doc-result-chip-3").textContent).toContain("invalid (");
    expect(screen.getByTestId("doc-result-row-1").textContent).toContain("2 Deployment/web (ns shop)");
    expect(screen.getByTestId("doc-result-partial").textContent).toContain("No rollback: applied documents stay applied.");
  });

  it("nothing applied: no partial note (nothing to roll back)", () => {
    render(<DocumentResult result={{ documents: [applied(0, "Deployment", "web", { state: "failed", reason: "timeout" })], applied: 0, failed: 1 }} />);
    expect(screen.getByTestId("doc-result-summary").textContent).toContain("0 applied, 1 failed");
    expect(screen.queryByTestId("doc-result-partial")).toBeNull();
  });

  it("a failure chip never shows server text: only the static reason copy", () => {
    render(<DocumentResult result={APPLY_PARTIAL} />);
    expect(screen.getByTestId("doc-result").textContent).not.toMatch(/\bundefined\b|\[object/);
  });

  it("source: no HTML injection, no Storage", () => {
    for (const banned of ["dangerouslySetInnerHTML", "innerHTML", "localStorage", "sessionStorage"]) expect(resultSource, banned).not.toContain(banned);
  });
});
