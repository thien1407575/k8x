/**
 * CS-06 acceptance tests — PodsTable virtualization, density, namespace column
 * (openspec/changes/cs-06-live-table/design.md §PodsTable).
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import PodsTable from "./PodsTable";
import { MOCK_PODS } from "../lib/mock-data";
import type { PodRow } from "../lib/api";

function many(n: number): PodRow[] {
  return Array.from({ length: n }, (_, i) => ({
    ...MOCK_PODS[1],
    name: `pod-${String(i).padStart(5, "0")}`,
  }));
}

const renderedRows = () => document.querySelectorAll('[data-testid^="pod-row-"]').length;

describe("PodsTable — CS-06", () => {
  it("virtualizes large lists: only a window of rows is in the DOM", () => {
    render(<PodsTable pods={many(5000)} viewportHeight={600} />);
    const n = renderedRows();
    expect(n).toBeGreaterThan(0);
    expect(n).toBeLessThan(100);
    expect(screen.getByText("pod-00000")).toBeTruthy();
    expect(screen.queryByText("pod-04999")).toBeNull();
    // a11y: total row count announced even though rows are virtual (+1 header row).
    expect(screen.getByTestId("pods-table").getAttribute("aria-rowcount")).toBe("5001");
  });

  it("small lists still render every row", () => {
    render(<PodsTable pods={MOCK_PODS} />);
    expect(renderedRows()).toBe(MOCK_PODS.length);
  });

  it("density defaults to compact and can be comfortable", () => {
    const { unmount } = render(<PodsTable pods={MOCK_PODS.slice(0, 2)} />);
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("compact");
    unmount();
    render(<PodsTable pods={MOCK_PODS.slice(0, 2)} density="comfortable" />);
    expect(screen.getByTestId("pods-table").getAttribute("data-density")).toBe("comfortable");
  });

  it("shows a Namespace column only for all-namespaces views", () => {
    const { unmount } = render(<PodsTable pods={MOCK_PODS.slice(0, 2)} />);
    expect(screen.queryByRole("columnheader", { name: "Namespace" })).toBeNull();
    unmount();
    render(<PodsTable pods={MOCK_PODS.slice(0, 2)} showNamespace />);
    expect(screen.getByRole("columnheader", { name: "Namespace" })).toBeTruthy();
  });
});
