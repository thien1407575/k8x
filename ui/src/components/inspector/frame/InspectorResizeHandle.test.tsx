/** CS-34-1a [red] — inspector width handle (design.md §34-1a, ui-ux §2). */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import InspectorResizeHandle from "./InspectorResizeHandle";

function setup(width: number) {
  const onResize = vi.fn();
  const onCommit = vi.fn();
  render(<InspectorResizeHandle width={width} onResize={onResize} onCommit={onCommit} />);
  return { onResize, onCommit, sep: screen.getByRole("separator") };
}

describe("InspectorResizeHandle", () => {
  it("is a focusable vertical separator with the width range", () => {
    const { sep } = setup(400);
    expect(sep.getAttribute("aria-orientation")).toBe("vertical");
    expect(sep.getAttribute("aria-valuemin")).toBe("320");
    expect(sep.getAttribute("aria-valuemax")).toBe("640");
    expect(sep.getAttribute("aria-valuenow")).toBe("400");
    expect(sep.tabIndex).toBe(0);
  });

  it("ArrowLeft widens by 16 and key up commits", () => {
    const { sep, onResize, onCommit } = setup(400);
    fireEvent.keyDown(sep, { key: "ArrowLeft" });
    expect(onResize).toHaveBeenLastCalledWith(416);
    fireEvent.keyUp(sep, { key: "ArrowLeft" });
    expect(onCommit).toHaveBeenCalled();
  });

  it("ArrowRight narrows by 16", () => {
    const { sep, onResize } = setup(400);
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    expect(onResize).toHaveBeenLastCalledWith(384);
  });

  it("keys clamp at the upper bound", () => {
    const { sep, onResize } = setup(632);
    fireEvent.keyDown(sep, { key: "ArrowLeft" });
    expect(onResize).toHaveBeenLastCalledWith(640);
  });

  it("keys clamp at the lower bound", () => {
    const { sep, onResize } = setup(330);
    fireEvent.keyDown(sep, { key: "ArrowRight" });
    expect(onResize).toHaveBeenLastCalledWith(320);
  });

  it("double-click resets to 400 and commits", () => {
    const { sep, onResize, onCommit } = setup(560);
    fireEvent.doubleClick(sep);
    expect(onResize).toHaveBeenLastCalledWith(400);
    expect(onCommit).toHaveBeenLastCalledWith(400);
  });
});
