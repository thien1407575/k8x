/**
 * CS-H9 acceptance — sidebar resize separator (openspec/changes/cs-h9-gear-sidebar-resize, D3).
 * READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import SidebarResizer, {
  SIDEBAR_WIDTH_DEFAULT,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  clampSidebarWidth,
} from "./SidebarResizer";

function Harness({ initial = SIDEBAR_WIDTH_DEFAULT }: { initial?: number }) {
  const [width, setWidth] = useState(initial);
  return (
    <>
      <SidebarResizer width={width} onWidthChange={setWidth} />
      <output data-testid="width">{width}</output>
    </>
  );
}

const sep = () => screen.getByRole("separator", { name: "Resize sidebar" });
const width = () => Number(screen.getByTestId("width").textContent);

describe("SidebarResizer (CS-H9 D3)", () => {
  it("exposes the limits and default", () => {
    expect(SIDEBAR_WIDTH_MIN).toBe(180);
    expect(SIDEBAR_WIDTH_MAX).toBe(480);
    expect(SIDEBAR_WIDTH_DEFAULT).toBe(232);
    expect(clampSidebarWidth(10)).toBe(180);
    expect(clampSidebarWidth(9999)).toBe(480);
    expect(clampSidebarWidth(300)).toBe(300);
  });

  it("is a focusable vertical separator with aria values", () => {
    render(<Harness />);
    const s = sep();
    expect(s.getAttribute("aria-orientation")).toBe("vertical");
    expect(s.getAttribute("aria-valuemin")).toBe("180");
    expect(s.getAttribute("aria-valuemax")).toBe("480");
    expect(s.getAttribute("aria-valuenow")).toBe("232");
    expect(s.tabIndex).toBe(0);
    expect(s.getAttribute("data-testid")).toBe("sidebar-resizer");
  });

  it("arrow keys step 16 px; Home/End jump to the limits", () => {
    render(<Harness />);
    fireEvent.keyDown(sep(), { key: "ArrowRight" });
    expect(width()).toBe(248);
    expect(sep().getAttribute("aria-valuenow")).toBe("248");
    fireEvent.keyDown(sep(), { key: "ArrowLeft" });
    fireEvent.keyDown(sep(), { key: "ArrowLeft" });
    expect(width()).toBe(216);
    fireEvent.keyDown(sep(), { key: "End" });
    expect(width()).toBe(480);
    fireEvent.keyDown(sep(), { key: "ArrowRight" });
    expect(width()).toBe(480);
    fireEvent.keyDown(sep(), { key: "Home" });
    expect(width()).toBe(180);
    fireEvent.keyDown(sep(), { key: "ArrowLeft" });
    expect(width()).toBe(180);
  });

  it("does not consume unhandled keys", () => {
    render(<Harness />);
    const ev = new KeyboardEvent("keydown", { key: "a", bubbles: true, cancelable: true });
    sep().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(false);
    const up = new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true, cancelable: true });
    sep().dispatchEvent(up);
    expect(up.defaultPrevented).toBe(false);
    expect(width()).toBe(232);
  });

  it("pointer drag resizes by the pointer delta, clamped", () => {
    render(<Harness />);
    // jsdom has no PointerEvent: a MouseEvent named pointer* carries clientX/button.
    const ptr = (type: string, clientX: number) =>
      fireEvent(sep(), new MouseEvent(type, { clientX, button: 0, bubbles: true, cancelable: true }));
    ptr("pointerdown", 100);
    ptr("pointermove", 150);
    expect(width()).toBe(282);
    ptr("pointermove", 1000);
    expect(width()).toBe(480);
    ptr("pointerup", 1000);
    ptr("pointermove", 0);
    expect(width()).toBe(480); // drag ended
  });

  it("double-click resets to the default", () => {
    render(<Harness initial={400} />);
    fireEvent.doubleClick(sep());
    expect(width()).toBe(232);
  });
});
