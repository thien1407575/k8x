/**
 * cs-38 [red] acceptance — the 25 action icons added under the frozen cs-ui-q1
 * Icon contract (DECISIONS #36/#57; design.md section 2). Planner-owned —
 * READ-ONLY for implementers. The generic per-icon contract and the
 * "own drawing" checks already run over every `ICON_NAMES` entry in
 * `Icon.test.tsx`; this file pins the names, their order and the contract for
 * the new ones, independent of that file's (soon replaced) exact-list pin.
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Icon, ICON_NAMES, type IconName } from "./Icon";

const ORIGINAL = [
  "warning",
  "error",
  "close",
  "check",
  "info",
  "status-dot",
  "pending",
  "context",
  "refresh",
  "chevron-right",
  "more",
  "arrow-up",
  "arrow-down",
] as const;

const NEW_NAMES = [
  "plus",
  "arrow-left",
  "terminal",
  "shell",
  "logs",
  "edit",
  "yaml",
  "delete",
  "scale",
  "restart",
  "copy",
  "stop",
  "port-forward",
  "undo",
  "wide",
  "density",
  "history",
  "follow",
  "wrap",
  "clock",
  "regex",
  "unsplit",
  "lock",
  "settings",
  "new-window",
] as const;

const SHAPES = "path, circle, rect, line, polyline, polygon, ellipse";
const FORBIDDEN = "use, image, foreignObject, script, style, a, text";

function svgOf(name: string): SVGSVGElement {
  const { container } = render(<Icon name={name as IconName} />);
  return container.firstElementChild as SVGSVGElement;
}

describe("cs-38 icon names", () => {
  // Integrity-ack I-2 (Opus G1, 2026-11-25): the tail is compared as a set, not in order.
  // CS-39 (merged first) appends "port-forward" right after the original 13, so the
  // relative order of the additions depends on merge order; only membership is a contract.
  it("keeps the original 13 names first and in order, then exactly the 25 new names", () => {
    expect((ICON_NAMES as readonly string[]).slice(0, ORIGINAL.length)).toEqual([...ORIGINAL]);
    expect([...(ICON_NAMES as readonly string[]).slice(ORIGINAL.length)].sort()).toEqual(
      [...NEW_NAMES].sort(),
    );
    expect(ICON_NAMES).toHaveLength(ORIGINAL.length + NEW_NAMES.length);
    expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length);
  });
});

describe.each(NEW_NAMES.map((n) => [n]))("cs-38 icon %s", (name) => {
  it("is a decorative, self-contained, token-coloured <svg> with real shapes", () => {
    const svg = svgOf(name);
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("focusable")).toBe("false");
    expect(svg.getAttribute("data-icon")).toBe(name);
    expect(svg.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(svg.getAttribute("width")).toBe("1em");
    expect(svg.getAttribute("height")).toBe("1em");
    expect(svg.textContent).toBe("");
    expect(svg.querySelectorAll(SHAPES).length).toBeGreaterThan(0);
    expect(svg.querySelectorAll(FORBIDDEN)).toHaveLength(0);
    for (const el of [svg, ...Array.from(svg.querySelectorAll("*"))]) {
      for (const attr of Array.from(el.attributes)) {
        if (attr.name === "fill" || attr.name === "stroke") {
          expect(["currentColor", "none"], `${name} <${el.tagName}> ${attr.name}`).toContain(attr.value);
        }
        expect(attr.name).not.toMatch(/^(href|xlink:href|style|on.*)$/i);
        expect(attr.value).not.toMatch(/url\(|https?:|data:/i);
      }
    }
  });

  it("has a drawing distinct from every other icon", () => {
    const mine = svgOf(name).innerHTML;
    expect(mine).not.toBe("");
    for (const other of ICON_NAMES) {
      if (other === name) continue;
      expect(svgOf(other).innerHTML, `${name} vs ${other}`).not.toBe(mine);
    }
  });
});
