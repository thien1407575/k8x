/**
 * CS-39 [red] — the `port-forward` icon
 * (openspec/changes/cs-39-inspector-port-forward/design.md §1.1).
 * The frozen-name-list pin in `Icon.test.tsx` is handled by Opus (tasks.md "Integrity-ack").
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Icon, ICON_NAMES } from "./Icon";

describe("Icon — port-forward (CS-39)", () => {
  it("is part of the name set", () => {
    expect(ICON_NAMES).toContain("port-forward");
  });

  it("renders a decorative, token-coloured <svg>", () => {
    const { container } = render(<Icon name="port-forward" />);
    const svg = container.firstElementChild as SVGSVGElement;
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("data-icon")).toBe("port-forward");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(svg.querySelectorAll("path, circle, rect, line, polyline, polygon").length).toBeGreaterThan(0);
    expect(svg.querySelectorAll("use, image, foreignObject, script, style, a, text").length).toBe(0);
  });
});
