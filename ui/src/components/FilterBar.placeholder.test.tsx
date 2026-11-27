/**
 * CS-44 (44-1) acceptance — FilterBar placeholder per kind + syntax hint as tooltip (design.md section 3).
 * Planner-owned, READ-ONLY for implementers. New props go through a spread. RED until 44-1.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import FilterBar from "./FilterBar";

const x = (o: Record<string, unknown>): Record<string, unknown> => o;

function setup(extra: Record<string, unknown> = {}) {
  render(<FilterBar appliedText="" onApply={vi.fn()} onClear={vi.fn()} ariaLabel="Filter deployments" {...extra} />);
  // By test id: the input becomes role=combobox when autocomplete is on (FilterBar.tsx:236).
  return screen.getByTestId("filter-input") as HTMLInputElement;
}

describe("FilterBar — placeholder and hint", () => {
  it("guard: without the props the placeholder is today's kubectl-syntax text", () => {
    const input = setup();
    expect(input.placeholder).toContain("kubectl get pods");
  });

  it("`placeholder` replaces the visible placeholder", () => {
    const input = setup(x({ placeholder: "Filter deployments" }));
    expect(input.placeholder).toBe("Filter deployments");
  });

  it("the syntax text is not lost: `hint` becomes the input tooltip and an aria-describedby text", () => {
    const input = setup(x({ placeholder: "Filter deployments", hint: "text · !text · /regex/" }));
    expect(input.title).toBe("text · !text · /regex/");
    const id = input.getAttribute("aria-describedby");
    expect(id).not.toBeNull();
    expect(document.getElementById(id as string)?.textContent).toBe("text · !text · /regex/");
  });
});
