/**
 * CS-26-1 acceptance - kind colour tokens in `src/index.css`
 * (openspec/changes/cs-26-kind-colors/design.md section "Tokens").
 * 16 resource slots + 1 neutral tool token, defined in @theme (dark) AND
 * overridden in the k8x-light block (the CS-ui-q1 test pins light keys ==
 * dark keys), pairwise distinct per theme, WCAG 2.2 AA text contrast on all
 * four surfaces (the kind label is small text).
 */
import { describe, expect, it } from "vitest";
import css from "./index.css?raw";
import { colorTokensOf, parseCss } from "./testing/cssRules";
import { AA_TEXT, contrastRatio } from "./lib/theme/contrast";
import { KIND_SLOT_COUNT } from "./lib/nav/kindMeta";

const blocks = parseCss(css);
const darkBlock = blocks.find((x) => x.prelude === "@theme");
const lightBlock = blocks.find((x) => x.prelude === ':root[data-theme="k8x-light"]');
const dark = darkBlock ? colorTokensOf(darkBlock) : new Map<string, string>();
const lightOverrides = lightBlock ? colorTokensOf(lightBlock) : new Map<string, string>();
const light = new Map([...dark, ...lightOverrides]);

const TOKENS = [
  ...Array.from({ length: KIND_SLOT_COUNT }, (_, i) => `--color-kind-${i + 1}`),
  "--color-kind-tool",
];
const SURFACES = ["--color-bg", "--color-bg2", "--color-panel", "--color-panel2"];

describe.each([
  ["k8x-dark", dark],
  ["k8x-light", light],
] as const)("kind colour tokens - %s", (_name, pal) => {
  it("defines every kind token as a hex colour", () => {
    for (const t of TOKENS) expect(pal.get(t), t).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it("the 16 resource slots are pairwise distinct", () => {
    const values = TOKENS.slice(0, KIND_SLOT_COUNT).map((t) => (pal.get(t) ?? "").toLowerCase());
    expect(new Set(values).size).toBe(KIND_SLOT_COUNT);
  });

  it("every kind token has >= 4.5:1 text contrast on bg, bg2, panel and panel2", () => {
    for (const t of TOKENS) {
      for (const s of SURFACES) {
        const r = contrastRatio(pal.get(t) ?? "", pal.get(s) ?? "");
        expect(r, `${t} on ${s} computable`).not.toBeNull();
        expect(r ?? 0, `${t} on ${s}`).toBeGreaterThanOrEqual(AA_TEXT);
      }
    }
  });
});

describe("kind colour tokens - light overrides", () => {
  it("the light block overrides every kind token", () => {
    for (const t of TOKENS) expect(lightOverrides.has(t), t).toBe(true);
  });
});
