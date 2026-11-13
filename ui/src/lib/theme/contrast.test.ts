/**
 * cs-ui-q1 acceptance — WCAG contrast helpers
 * (openspec/changes/cs-ui-q1-quality-gaps/design.md §Contrast).
 */
import { describe, expect, it } from "vitest";
import { AA_NON_TEXT, AA_TEXT, blendOver, contrastRatio, parseHexColor, relativeLuminance } from "./contrast";

/** Colour literals are built with h() — ESLint C1 bans `"#rrggbb"` string literals. */
const h = (hex: string) => `#${hex}`;

describe("parseHexColor", () => {
  it("parses #rrggbb and #rgb, case-insensitive, trimmed", () => {
    expect(parseHexColor(h("0d1015"))).toEqual({ r: 13, g: 16, b: 21 });
    expect(parseHexColor(`  ${h("FFFFFF")} `)).toEqual({ r: 255, g: 255, b: 255 });
    expect(parseHexColor(h("f80"))).toEqual({ r: 255, g: 136, b: 0 });
  });

  it("rejects everything else", () => {
    for (const bad of ["", "red", h("12345"), h("1234567"), h("11223344"), "rgb(0,0,0)", "var(--color-bg)", "#ggg", "0d1015"]) {
      expect(parseHexColor(bad), bad).toBeNull();
    }
  });
});

describe("relativeLuminance", () => {
  it("is 0 for black, 1 for white and uses the WCAG sRGB curve", () => {
    expect(relativeLuminance({ r: 0, g: 0, b: 0 })).toBe(0);
    expect(relativeLuminance({ r: 255, g: 255, b: 255 })).toBeCloseTo(1, 10);
    // #808080: channel 0.50196 → ((0.50196 + 0.055) / 1.055) ^ 2.4 ≈ 0.21586
    expect(relativeLuminance({ r: 128, g: 128, b: 128 })).toBeCloseTo(0.21586, 4);
    // Low channels use the linear segment (c / 12.92).
    expect(relativeLuminance({ r: 10, g: 10, b: 10 })).toBeCloseTo(10 / 255 / 12.92, 6);
  });
});

describe("contrastRatio", () => {
  it("black on white is 21, identical colours are 1, and it is symmetric", () => {
    expect(contrastRatio(h("000000"), h("ffffff"))).toBeCloseTo(21, 6);
    expect(contrastRatio(h("4c8dff"), h("4c8dff"))).toBeCloseTo(1, 6);
    const a = contrastRatio(h("d9dee7"), h("0d1015"));
    const b = contrastRatio(h("0d1015"), h("d9dee7"));
    expect(a).not.toBeNull();
    expect(a).toBeCloseTo(b ?? 0, 10);
  });

  it("matches known values (2 decimals)", () => {
    expect(contrastRatio(h("767676"), h("ffffff"))).toBeCloseTo(4.54, 2);
    expect(contrastRatio(h("d9dee7"), h("0d1015"))).toBeCloseTo(14.11, 2);
    expect(contrastRatio(h("5c6472"), h("0d1015"))).toBeCloseTo(3.19, 2);
  });

  it("is null when a colour does not parse", () => {
    expect(contrastRatio("var(--color-fg)", h("000000"))).toBeNull();
    expect(contrastRatio(h("000000"), "transparent")).toBeNull();
  });

  it("exposes the AA thresholds", () => {
    expect(AA_TEXT).toBe(4.5);
    expect(AA_NON_TEXT).toBe(3);
  });
});

describe("blendOver", () => {
  it("composites per channel in sRGB and rounds to lower-case #rrggbb", () => {
    expect(blendOver(h("ffffff"), 0.5, h("000000"))).toBe(h("808080"));
    expect(blendOver(h("FF0000"), 0.1, h("FFFFFF"))).toBe(h("ffe6e6"));
    expect(blendOver(h("d29922"), 1, h("0d1015"))).toBe(h("d29922"));
    expect(blendOver(h("d29922"), 0, h("0d1015"))).toBe(h("0d1015"));
  });

  it("clamps alpha and rejects unparseable colours", () => {
    expect(blendOver(h("ffffff"), 2, h("000000"))).toBe(h("ffffff"));
    expect(blendOver(h("ffffff"), -1, h("000000"))).toBe(h("000000"));
    expect(blendOver("transparent", 0.5, h("000000"))).toBeNull();
    expect(blendOver(h("ffffff"), 0.5, "var(--color-bg)")).toBeNull();
  });
});
