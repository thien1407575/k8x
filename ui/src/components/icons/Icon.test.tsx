/**
 * cs-ui-q1 acceptance — inline SVG icons (DECISIONS #36; ui-quality.md §4;
 * openspec/changes/cs-ui-q1-quality-gaps/design.md §Icon).
 */
import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import { Icon, ICON_NAMES, type IconName } from "./Icon";
import iconSource from "./Icon.tsx?raw";

const SHAPES = "path, circle, rect, line, polyline, polygon, ellipse";
const FORBIDDEN_ELEMENTS = "use, image, foreignObject, script, style, a, text";

function renderIcon(name: IconName, className?: string): SVGSVGElement {
  const { container } = render(<Icon name={name} className={className} />);
  const svg = container.firstElementChild;
  expect(svg, `${name}: renders an element`).not.toBeNull();
  expect(svg?.tagName.toLowerCase(), `${name}: root is <svg>`).toBe("svg");
  return svg as SVGSVGElement;
}

describe("Icon", () => {
  // Integrity-ack (CS-39 OQ-39-1, Opus 2026-11-25): the exact-list pin became
  // invariants so CS-38/CS-39 can append icons. The original 13 names stay
  // frozen (order and presence); additions are appended, unique, kebab-case.
  it("keeps the original names first and only appends unique kebab-case names", () => {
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
    ];
    expect(ICON_NAMES.slice(0, ORIGINAL.length)).toEqual(ORIGINAL);
    expect(new Set(ICON_NAMES).size).toBe(ICON_NAMES.length);
    for (const name of ICON_NAMES) {
      expect(name, `${name}: kebab-case`).toMatch(/^[a-z]+(-[a-z]+)*$/);
    }
  });

  it.each(ICON_NAMES.map((n) => [n]))("%s is a decorative, self-contained, token-coloured <svg>", (name) => {
    const svg = renderIcon(name);
    expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(svg.getAttribute("focusable")).toBe("false");
    expect(svg.getAttribute("data-icon")).toBe(name);
    expect(svg.getAttribute("viewBox")).toBe("0 0 16 16");
    expect(svg.getAttribute("width")).toBe("1em");
    expect(svg.getAttribute("height")).toBe("1em");
    expect(svg.textContent).toBe("");
    expect(svg.querySelectorAll(SHAPES).length).toBeGreaterThan(0);
    expect(svg.querySelectorAll(FORBIDDEN_ELEMENTS)).toHaveLength(0);
    for (const el of [svg, ...Array.from(svg.querySelectorAll("*"))]) {
      for (const attr of Array.from(el.attributes)) {
        if (attr.name === "fill" || attr.name === "stroke") {
          expect(["currentColor", "none"], `${name} <${el.tagName}> ${attr.name}`).toContain(attr.value);
        }
        expect(attr.name, `${name}: no href/style/event attributes`).not.toMatch(/^(href|xlink:href|style|on.*)$/i);
        expect(attr.value, `${name}: no url()/remote reference`).not.toMatch(/url\(|https?:|data:/i);
      }
    }
  });

  it("every icon has its own drawing", () => {
    const drawings = ICON_NAMES.map((n) => renderIcon(n).innerHTML);
    expect(new Set(drawings).size).toBe(ICON_NAMES.length);
  });

  it("passes className through for size/colour tokens", () => {
    const svg = renderIcon("warning", "shrink-0 text-warn");
    expect(svg.getAttribute("class")).toBe("shrink-0 text-warn");
  });

  it("is authored as JSX: no string SVG, raw HTML, remote or <use> references", () => {
    const code = iconSource.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    for (const banned of [/[iI]nnerHTML/, /<svg[^>]*>\s*['"`]/, /["'`]<svg/, /https?:/, /xlink/, /<use\b/, /<image\b/, /\bimport\s.*\.svg/]) {
      expect(code, String(banned)).not.toMatch(banned);
    }
  });
});
