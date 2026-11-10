/**
 * CS-05 acceptance test — PodsTable
 * (openspec/changes/cs-05-ipc-ui-pods/design.md §Acceptance tests).
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";

const three = MOCK_PODS.slice(0, 3); // x2k9p CrashLoopBackOff · q8f2j Running · ml3x8 Running

describe("PodsTable", () => {
  it("renders kubectl-style columns and one row per pod", () => {
    render(<PodsTable pods={three} />);
    for (const col of ["Status", "Name", "Ready", "Restarts", "Node", "Age"]) {
      expect(screen.getByText(col), `missing column ${col}`).toBeTruthy();
    }
    expect(screen.getByText("checkout-api-7d9f8b6c4-x2k9p")).toBeTruthy();
    expect(screen.getByText("checkout-api-6b8d7f5c9-q8f2j")).toBeTruthy();
    expect(screen.getByText("checkout-worker-5f7c9d-ml3x8")).toBeTruthy();
    expect(screen.getByText("0/1")).toBeTruthy();
  });

  it("status chip carries text, not only color (D3)", () => {
    render(<PodsTable pods={three} />);
    expect(screen.getByText("CrashLoopBackOff")).toBeTruthy();
    expect(screen.getAllByText("Running")).toHaveLength(2);
  });

  it("flags the CrashLoopBackOff row with an err class", () => {
    render(<PodsTable pods={three} />);
    const row = screen.getByTestId("pod-row-checkout-api-7d9f8b6c4-x2k9p");
    expect(row.className).toContain("err");
  });

  it("shows an empty state when there are no pods", () => {
    render(<PodsTable pods={[]} />);
    expect(screen.getByTestId("pods-empty")).toBeTruthy();
  });
});
