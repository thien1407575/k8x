/**
 * CS-06 acceptance tests — FilterBar
 * (openspec/changes/cs-06-live-table/design.md §FilterBar).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import FilterBar from "./FilterBar";

function setup(appliedText = "", serverError: string | null = null) {
  const onApply = vi.fn();
  const onClear = vi.fn();
  render(<FilterBar appliedText={appliedText} onApply={onApply} onClear={onClear} serverError={serverError} />);
  const input = screen.getByTestId("filter-input") as HTMLInputElement;
  return { onApply, onClear, input };
}

function submit(input: HTMLInputElement, text: string) {
  fireEvent.change(input, { target: { value: text } });
  fireEvent.keyDown(input, { key: "Enter" });
}

describe("FilterBar", () => {
  it("applies a valid filter on Enter with the parsed AST", () => {
    const { onApply, input } = setup();
    expect(input.getAttribute("aria-label")).toBe("Filter pods");
    submit(input, "-l app=web nginx");
    expect(onApply).toHaveBeenCalledTimes(1);
    const [ast, text] = onApply.mock.calls[0];
    expect(text).toBe("-l app=web nginx");
    expect(ast.labelSelector).toBe("app=web");
    expect(ast.terms).toEqual([{ kind: "text", value: "nginx", negate: false }]);
    expect(screen.queryByTestId("filter-error")).toBeNull();
  });

  it("shows a positioned syntax error under the input and does not apply", () => {
    const { onApply, input } = setup();
    submit(input, "nginx -l");
    const error = screen.getByTestId("filter-error");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toContain("-l");
    expect(error.textContent).toContain("col 7");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(onApply).not.toHaveBeenCalled();
  });

  it("renders one chip per applied condition marked server or local", () => {
    setup("-l app=web !nginx");
    const chips = screen.getAllByTestId("filter-chip");
    expect(chips).toHaveLength(2);
    expect(chips[0].textContent).toContain("-l app=web");
    expect(chips[0].textContent).toContain("server");
    expect(chips[1].textContent).toContain("!nginx");
    expect(chips[1].textContent).toContain("local");
  });

  it("Esc clears the text and the filter", () => {
    const { onClear, input } = setup("nginx");
    fireEvent.change(input, { target: { value: "nginx -l" } });
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(onClear).toHaveBeenCalledTimes(1);
    expect(input.value).toBe("");
    expect(screen.queryByTestId("filter-error")).toBeNull();
  });

  it("shows the sanitized server error under the input", () => {
    setup("-l app=web", "the API server rejected the label/field selector");
    expect(screen.getByTestId("filter-server-error").textContent).toContain("rejected the label/field selector");
  });
});
