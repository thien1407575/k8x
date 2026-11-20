/**
 * CS-26-1 acceptance - group colour tokens in `src/index.css`
 * (openspec/changes/cs-26-kind-colors/design.md section "Tokens", R-26-1).
 * 7 group tokens (`--color-group-<id>`, one per sidebar group) + 1 neutral
 * token (`--color-group-neutral`), defined in @theme (dark) AND
 * overridden in the k8x-light block (the CS-ui-q1 test pins light keys ==
 * dark keys), pairwise distinct per theme, WCAG 2.2 AA text contrast on all
 * four surfaces (the kind label is small text).
 */
import { describe, expect, it } from "vitest";
import css from "./index.css?raw";
import { colorTokensOf, parseCss } from "./testing/cssRules";
import { AA_TEXT, contrastRatio } from "./lib/theme/contrast";
import { NEUTRAL_COLOR_VAR, groupColorVar } from "./lib/nav/kindMeta";
import { NAV_GROUP_IDS } from "./lib/nav/tree";

const blocks = parseCss(css);
const darkBlock = blocks.find((x) => x.prelude === "@theme");
const lightBlock = blocks.find((x) => x.prelude === ':root[data-theme="k8x-light"]');
const dark = darkBlock ? colorTokensOf(darkBlock) : new Map<string, string>();
const lightOverrides = lightBlock ? colorTokensOf(lightBlock) : new Map<string, string>();
const light = new Map([...dark, ...lightOverrides]);

// Literal names (not derived) so a stubbed `groupColorVar` cannot hide a gap.
const GROUP_TOKENS = NAV_GROUP_IDS.map((id) => `--color-group-${id}`);
const TOKENS = [...GROUP_TOKENS, "--color-group-neutral"];
const SURFACES = ["--color-bg", "--color-bg2", "--color-panel", "--color-panel2"];

describe.each([
  ["k8x-dark", dark],
  ["k8x-light", light],
] as const)("group colour tokens - %s", (_name, pal) => {
  it("defines every group token as a hex colour", () => {
    for (const t of TOKENS) expect(pal.get(t), t).toMatch(/^#[0-9a-fA-F]{6}$/);
  });

  it("the 7 group colours and the neutral token are pairwise distinct", () => {
    const values = TOKENS.map((t) => (pal.get(t) ?? "").toLowerCase());
    expect(new Set(values).size).toBe(8);
  });

  it("every group token has >= 4.5:1 text contrast on bg, bg2, panel and panel2", () => {
    for (const t of TOKENS) {
      for (const s of SURFACES) {
        const r = contrastRatio(pal.get(t) ?? "", pal.get(s) ?? "");
        expect(r, `${t} on ${s} computable`).not.toBeNull();
        expect(r ?? 0, `${t} on ${s}`).toBeGreaterThanOrEqual(AA_TEXT);
      }
    }
  });
});

describe("group colour tokens - light overrides + names", () => {
  it("the light block overrides every group token", () => {
    for (const t of TOKENS) expect(lightOverrides.has(t), t).toBe(true);
  });

  it("the token names are the ones kindMeta hands out", () => {
    expect(NAV_GROUP_IDS.map((id) => groupColorVar(id))).toEqual(GROUP_TOKENS);
    expect(NEUTRAL_COLOR_VAR).toBe("--color-group-neutral");
  });

  it("the old 16-slot kind tokens are gone", () => {
    expect(css).not.toMatch(/--color-kind-/);
  });
});
