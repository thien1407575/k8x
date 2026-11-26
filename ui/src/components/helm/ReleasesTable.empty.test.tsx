/**
 * CS-53 acceptance — compact empty state (design.md §4, R-53-4). Planner-owned, READ-ONLY.
 * Fails today: the empty state is one long paragraph with no CTA button.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ReleasesTable from "./ReleasesTable";
import type { ReleasesState } from "../../lib/helm/useReleases";

const EMPTY: ReleasesState = { state: "available", releases: [] };

function mount(namespace: string | null, allNamespaces: boolean) {
  const onAllNamespaces = vi.fn();
  render(
    <ReleasesTable
      result={EMPTY}
      namespace={namespace}
      allNamespaces={allNamespaces}
      onAllNamespaces={onAllNamespaces}
      selected={null}
      onSelect={vi.fn()}
      onRefresh={vi.fn()}
    />,
  );
  return onAllNamespaces;
}

describe("ReleasesTable — compact empty state", () => {
  it("scoped: short title + one-line hint + 'Show all namespaces' CTA", () => {
    const onAll = mount("shop", false);
    const e = screen.getByTestId("helm-empty");
    expect(e.textContent).toContain("No Helm releases in shop");
    expect((e.textContent ?? "").length).toBeLessThanOrEqual(110);
    fireEvent.click(screen.getByRole("button", { name: "Show all namespaces" }));
    expect(onAll).toHaveBeenCalledWith(true);
  });

  it("all namespaces: no CTA (nothing to widen)", () => {
    mount(null, true);
    expect(screen.getByTestId("helm-empty").textContent).toMatch(/all namespaces/i);
    expect(screen.queryByRole("button", { name: "Show all namespaces" })).toBeNull();
  });
});
