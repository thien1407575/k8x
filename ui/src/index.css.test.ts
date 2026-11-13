/**
 * cs-ui-q1 acceptance — global stylesheet (`src/index.css`): selectable
 * content, reduced motion that keeps state feedback, `k8x-light` tokens,
 * themed browser surfaces, tabular numbers, WCAG 2.2 AA token contrast
 * (DECISIONS #36; ui-quality.md §2.3, §2.6, §5; ui-shell §8;
 * openspec/changes/cs-ui-q1-quality-gaps/design.md §CSS, §Contrast).
 *
 * jsdom applies no stylesheet, so the file is checked structurally via the
 * raw text (`vite.config.ts` → `test.css.include`).
 */
import { describe, expect, it } from "vitest";
import css from "./index.css?raw";
import { type CssBlock, colorTokensOf, declOf, parseCss, selectorsOf, tokenRefs } from "./testing/cssRules";
import { AA_NON_TEXT, AA_TEXT, blendOver, contrastRatio } from "./lib/theme/contrast";

const blocks = parseCss(css);
const LIGHT_SELECTOR = ':root[data-theme="k8x-light"]';
const BASE_LAYER = "@layer base";
const REDUCED_MOTION = "@media (prefers-reduced-motion: reduce)";

const inLayerBase = (b: CssBlock) => b.parents.includes(BASE_LAYER);
const hasSelector = (b: CssBlock, sel: string) => selectorsOf(b.prelude).includes(sel);
const isRule = (b: CssBlock) => !b.prelude.startsWith("@");

function themeBlock(): CssBlock {
  const b = blocks.find((x) => x.prelude === "@theme");
  if (!b) throw new Error("@theme block missing");
  return b;
}

function lightBlock(): CssBlock | undefined {
  return blocks.find((b) => b.prelude === LIGHT_SELECTOR && inLayerBase(b));
}

/** Resolved palette of a theme: `@theme` values, overridden by the light block for k8x-light. */
function palette(theme: "k8x-dark" | "k8x-light"): Map<string, string> {
  const dark = colorTokensOf(themeBlock());
  if (theme === "k8x-dark") return dark;
  const light = lightBlock();
  return new Map([...dark, ...(light ? colorTokensOf(light) : new Map<string, string>())]);
}

const KNOWN_TOKENS = [
  "bg", "bg2", "panel", "panel2", "border", "border2", "fg", "muted", "faint",
  "accent", "ok", "warn", "err", "info", "prod", "ai",
].map((n) => `--color-${n}`);
const SURFACES = ["bg", "bg2", "panel", "panel2"];
const TEXT_TOKENS = ["fg", "muted", "faint", "accent", "ok", "warn", "err", "info", "prod", "ai"];
/** Tinted backgrounds the UI renders (`bg-x/NN`), over the base surfaces they sit on. */
const TINTS: [string, number][] = [
  ["warn", 0.1],
  ["err", 0.1],
  ["accent", 0.1],
  ["info", 0.15],
  ["warn", 0.15], // ruling (Claude, 2026-11-14): TabStrip `tab-stale` renders bg-warn/15
];
const THEMES = ["k8x-dark", "k8x-light"] as const;

function ratio(pal: Map<string, string>, a: string, b: string): number {
  const r = contrastRatio(pal.get(`--color-${a}`) ?? "", pal.get(`--color-${b}`) ?? "");
  expect(r, `contrast ${a} / ${b} must be computable (hex tokens)`).not.toBeNull();
  return r ?? 0;
}

describe("content is selectable; chrome is not (ui-quality §2.6)", () => {
  it("no root-level rule disables selection", () => {
    for (const b of blocks.filter(isRule)) {
      const roots = selectorsOf(b.prelude).filter((s) => ["html", "body", "#root", ":root", "*"].includes(s));
      if (roots.length === 0) continue;
      expect(declOf(b, "user-select")?.value, `${b.prelude} user-select`).not.toBe("none");
      expect(declOf(b, "-webkit-user-select")?.value, `${b.prelude} -webkit-user-select`).not.toBe("none");
    }
  });

  it("chrome (buttons, tabs, nav rails, table headers) is non-selectable in @layer base", () => {
    const chrome = blocks.find(
      (b) => isRule(b) && inLayerBase(b) && declOf(b, "user-select")?.value === "none",
    );
    expect(chrome, "a @layer base rule with user-select: none").toBeDefined();
    const sels = selectorsOf(chrome?.prelude ?? "");
    for (const s of ["button", '[role="tab"]', "nav", "th"]) expect(sels, s).toContain(s);
  });

  it("content elements are never made non-selectable", () => {
    const content = ["td", "tr", "table", "p", "pre", "code", "li", "span", "div", ".mono", "input", "textarea"];
    for (const b of blocks.filter(isRule)) {
      if (declOf(b, "user-select")?.value !== "none") continue;
      for (const s of selectorsOf(b.prelude)) expect(content, `${s} must stay selectable`).not.toContain(s);
    }
  });
});

describe("reduced motion keeps non-motion feedback (ui-quality §2.3)", () => {
  const rm = () => blocks.filter((b) => b.parents.includes(REDUCED_MOTION));

  it("has a prefers-reduced-motion block", () => {
    expect(rm().length).toBeGreaterThan(0);
  });

  it("does not zero every duration (no blanket 0.01ms override)", () => {
    expect(css).not.toMatch(/0\.01ms/);
    for (const b of rm()) {
      for (const d of b.decls.filter((x) => /(transition|animation)-duration$/.test(x.prop))) {
        const ms = d.value.split(",").map((v) => (v.trim().endsWith("ms") ? parseFloat(v) : parseFloat(v) * 1000));
        expect(Math.min(...ms), `${b.prelude} ${d.prop}: ${d.value}`).toBeGreaterThanOrEqual(100);
      }
    }
  });

  it("restricts transitions to colour/opacity for every element", () => {
    const rule = rm().find((b) => hasSelector(b, "*") && declOf(b, "transition-property"));
    expect(rule, "* { transition-property: … } inside the reduced-motion block").toBeDefined();
    const props = (declOf(rule as CssBlock, "transition-property")?.value ?? "").split(",").map((p) => p.trim());
    for (const keep of ["color", "background-color", "border-color", "opacity"]) expect(props, keep).toContain(keep);
    for (const motion of ["all", "transform", "translate", "scale", "rotate", "top", "left", "right", "bottom", "inset", "margin", "width", "height"]) {
      expect(props, motion).not.toContain(motion);
    }
  });

  it("stops keyframe animation (skeleton shimmer, spin, ping) and smooth scrolling", () => {
    const anim = rm().find(
      (b) => hasSelector(b, "*") && (declOf(b, "animation")?.value === "none" || declOf(b, "animation-name")?.value === "none"),
    );
    expect(anim, "* { animation: none } inside the reduced-motion block").toBeDefined();
    const scroll = rm().find((b) => declOf(b, "scroll-behavior")?.value === "auto");
    expect(scroll, "scroll-behavior: auto inside the reduced-motion block").toBeDefined();
  });
});

describe("k8x-light tokens (ui-shell §8)", () => {
  it("k8x-dark @theme still defines every known token", () => {
    const dark = colorTokensOf(themeBlock());
    for (const t of KNOWN_TOKENS) expect(dark.has(t), t).toBe(true);
  });

  it(`${LIGHT_SELECTOR} in @layer base overrides exactly every @theme colour token`, () => {
    const light = lightBlock();
    expect(light, `${LIGHT_SELECTOR} block inside @layer base`).toBeDefined();
    const lightKeys = Array.from(colorTokensOf(light as CssBlock).keys()).sort();
    const darkKeys = Array.from(colorTokensOf(themeBlock()).keys()).sort();
    expect(lightKeys).toEqual(darkKeys);
  });

  it("every token of both palettes is a hex colour (contrast-checkable)", () => {
    for (const theme of THEMES) {
      for (const [k, v] of palette(theme)) expect(v, `${theme} ${k}`).toMatch(/^#[0-9a-fA-F]{6}$/);
    }
  });

  it("light is a real palette, not a copy of dark", () => {
    const dark = palette("k8x-dark");
    const light = palette("k8x-light");
    for (const k of ["--color-bg", "--color-panel", "--color-fg", "--color-muted"]) {
      expect(light.get(k), k).not.toBe(dark.get(k));
    }
  });

  it("color-scheme follows the theme (native controls, scrollbars)", () => {
    const rootDark = blocks.find((b) => inLayerBase(b) && hasSelector(b, ":root") && declOf(b, "color-scheme"));
    expect(declOf(rootDark ?? themeBlock(), "color-scheme")?.value).toBe("dark");
    expect(declOf(lightBlock() ?? themeBlock(), "color-scheme")?.value).toBe("light");
  });
});

describe("themed browser surfaces (ui-quality §2.6, checklist #14)", () => {
  const withProp = (prop: string) => blocks.filter((b) => isRule(b) && declOf(b, prop));

  it("::selection uses tokens", () => {
    const sel = blocks.find((b) => hasSelector(b, "::selection"));
    expect(sel, "::selection rule").toBeDefined();
    const bg = declOf(sel as CssBlock, "background-color") ?? declOf(sel as CssBlock, "background");
    expect(tokenRefs(bg?.value ?? "").length, "::selection background from a token").toBeGreaterThan(0);
  });

  it("caret-color uses a token", () => {
    const caret = withProp("caret-color");
    expect(caret.length).toBeGreaterThan(0);
    for (const b of caret) expect(tokenRefs(declOf(b, "caret-color")?.value ?? "").length, b.prelude).toBe(1);
  });

  it("focus ring is a token outline on :focus-visible in @layer base, >= 3:1 on every surface in both themes", () => {
    const ring = blocks.find((b) => inLayerBase(b) && hasSelector(b, ":focus-visible"));
    expect(ring, ":focus-visible rule in @layer base").toBeDefined();
    const outline = declOf(ring as CssBlock, "outline-color") ?? declOf(ring as CssBlock, "outline");
    const refs = tokenRefs(outline?.value ?? "");
    expect(refs.length, "outline colour from a token").toBe(1);
    const token = (refs[0] ?? "").replace("--color-", "");
    for (const theme of THEMES) {
      for (const s of SURFACES) {
        expect(ratio(palette(theme), token, s), `${theme} focus ${token}/${s}`).toBeGreaterThanOrEqual(AA_NON_TEXT);
      }
    }
  });

  it("scrollbars are themed for Chromium (scrollbar-color) and WebKit (::-webkit-scrollbar-thumb), thumb >= 3:1", () => {
    const sb = withProp("scrollbar-color");
    expect(sb.length, "scrollbar-color rule").toBeGreaterThan(0);
    const value = declOf(sb[0], "scrollbar-color")?.value ?? "";
    const refs = tokenRefs(value);
    expect(refs.length, `scrollbar-color from tokens: ${value}`).toBeGreaterThan(0);
    expect(value.replace(/var\([^)]*\)/g, "").trim(), "only tokens or transparent").toMatch(/^(transparent)?$/);
    const thumb = refs[0].replace("--color-", "");
    for (const theme of THEMES) {
      for (const s of SURFACES) {
        expect(ratio(palette(theme), thumb, s), `${theme} thumb ${thumb}/${s}`).toBeGreaterThanOrEqual(AA_NON_TEXT);
      }
    }
    const wk = blocks.find((b) => hasSelector(b, "::-webkit-scrollbar-thumb"));
    expect(wk, "::-webkit-scrollbar-thumb rule").toBeDefined();
    const wkBg = declOf(wk as CssBlock, "background-color") ?? declOf(wk as CssBlock, "background");
    expect(tokenRefs(wkBg?.value ?? "").length, "webkit thumb from a token").toBe(1);
  });

  it("numbers in tables are tabular", () => {
    const tab = blocks.find(
      (b) =>
        isRule(b) &&
        (declOf(b, "font-variant-numeric")?.value ?? "").includes("tabular-nums") &&
        selectorsOf(b.prelude).some((s) => s === "table" || s === "td"),
    );
    expect(tab, "table/td { font-variant-numeric: tabular-nums }").toBeDefined();
  });

  it("colours outside the token definitions come only from tokens (C1)", () => {
    const light = lightBlock();
    for (const b of blocks) {
      if (b.prelude === "@theme" || b === light) continue;
      for (const d of b.decls) {
        if (d.prop.startsWith("--color-")) {
          throw new Error(`${b.prelude}: ${d.prop} defined outside @theme / ${LIGHT_SELECTOR}`);
        }
        expect(d.value, `${b.prelude} { ${d.prop} }`).not.toMatch(/#[0-9a-fA-F]{3,8}\b|\b(rgba?|hsla?|oklch|oklab|lab|lch)\(/);
      }
    }
  });
});

describe("WCAG 2.2 AA token contrast in both themes (checklist #12)", () => {
  it.each(THEMES.map((t) => [t]))("%s: every text token >= 4.5:1 on every surface", (theme) => {
    const pal = palette(theme);
    const fails: string[] = [];
    for (const t of TEXT_TOKENS) {
      for (const s of SURFACES) {
        const r = ratio(pal, t, s);
        if (r < AA_TEXT) fails.push(`${t}/${s}=${r.toFixed(2)}`);
      }
    }
    expect(fails).toEqual([]);
  });

  it.each(THEMES.map((t) => [t]))("%s: status/fg/muted text >= 4.5:1 on the tinted rows/notes", (theme) => {
    const pal = palette(theme);
    const fails: string[] = [];
    for (const [tint, alpha] of TINTS) {
      for (const base of ["bg", "bg2"]) {
        const bg = blendOver(pal.get(`--color-${tint}`) ?? "", alpha, pal.get(`--color-${base}`) ?? "");
        expect(bg, `${theme} ${tint}/${alpha}@${base}`).not.toBeNull();
        for (const t of [tint, "fg", "muted"]) {
          const r = contrastRatio(pal.get(`--color-${t}`) ?? "", bg ?? "") ?? 0;
          if (r < AA_TEXT) fails.push(`${t} on ${tint}/${alpha}@${base}=${r.toFixed(2)}`);
        }
      }
    }
    expect(fails).toEqual([]);
  });
});
