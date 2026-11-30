/**
 * cs-ui-q3 [red] slice q3-1 acceptance: design-refresh tokens, font stacks and
 * the removal of the error-row tint (openspec/changes/cs-ui-q3-design-refresh,
 * mockup docs/vi/design/mockups/design-refresh-v1.html). Planner-owned, READ-ONLY.
 *
 * jsdom applies no stylesheet, so index.css is checked structurally via the raw
 * text, exactly like index.css.test.ts (which stays untouched and must stay green).
 */
import { describe, expect, it } from "vitest";
import css from "./index.css?raw";
import { colorTokensOf, declOf, parseCss, selectorsOf } from "./testing/cssRules";
import { AA_TEXT, contrastRatio } from "./lib/theme/contrast";

const blocks = parseCss(css);
const theme = blocks.find((b) => b.prelude === "@theme");
const light = blocks.find((b) => b.prelude === ':root[data-theme="k8x-light"]');
const dark = theme ? colorTokensOf(theme) : new Map<string, string>();
const lightOnly = light ? colorTokensOf(light) : new Map<string, string>();
const lightAll = new Map([...dark, ...lightOnly]);

const DARK_RAW: Record<string, string> = {
  bg: "0f1114", bg2: "14171b", panel: "1a1e23", panel2: "20252b", border: "22272e", border2: "343b45",
  fg: "e3e6ea", muted: "a0a8b3", faint: "858d99", accent: "5b97ff", ok: "3fb950", warn: "d6a02a", err: "ff6a5f",
};
const LIGHT_RAW: Record<string, string> = {
  bg: "ffffff", bg2: "f5f6f8", panel: "eceef1", panel2: "e6e9ed", border: "dfe3e8", border2: "c3c9d1",
  fg: "1c2126", muted: "4f5862", faint: "5d6670",
  // darkened one step (#1a7a3a was 4.43:1 on the new light panel2): measured by the planner
  "group-network": "17702f",
};
const UNCHANGED_RAW: Record<string, string> = { info: "58a6ff", prod: "ff6b6b", ai: "bc8cff" };
// C1 (no hex literals in TS): values are written without "#" and hashed here.
const hashed = (o: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, `#${v}`]));
const DARK = hashed(DARK_RAW);
const LIGHT = hashed(LIGHT_RAW);
const UNCHANGED_DARK = hashed(UNCHANGED_RAW);
const SURFACES = ["bg", "bg2", "panel", "panel2"];
const TEXT = ["fg", "muted", "faint", "accent", "ok", "warn", "err", "info", "prod", "ai"];

describe("q3-1 dark tokens (@theme)", () => {
  it.each(Object.entries(DARK))("--color-%s is %s", (name, hex) => {
    expect(dark.get(`--color-${name}`)).toBe(hex);
  });
  it.each(Object.entries(UNCHANGED_DARK))("--color-%s is unchanged", (name, hex) => {
    expect(dark.get(`--color-${name}`)).toBe(hex);
  });
  it("--spacing-hit stays 24px", () => {
    expect(theme && declOf(theme, "--spacing-hit")?.value).toBe("24px");
  });
});

describe("q3-1 light tokens (k8x-light block)", () => {
  it.each(Object.entries(LIGHT))("--color-%s is %s", (name, hex) => {
    expect(lightAll.get(`--color-${name}`)).toBe(hex);
  });
  it("accent / ok / warn / err are unchanged", () => {
    expect([lightAll.get("--color-accent"), lightAll.get("--color-ok"), lightAll.get("--color-warn"), lightAll.get("--color-err")]).toEqual([
      "0a58c2", "17702f", "7d5200", "b4232b",
    ].map((v) => `#${v}`));
  });
});

describe("q3-1 AA contrast with the refreshed palette (guard: also holds today)", () => {
  it.each(["k8x-dark", "k8x-light"] as const)("%s: every text token >= 4.5:1 on all four surfaces", (t) => {
    const pal = t === "k8x-dark" ? dark : lightAll;
    const fails: string[] = [];
    for (const tok of [...TEXT, "group-network", "group-custom", "group-cluster"]) {
      for (const s of SURFACES) {
        const r = contrastRatio(pal.get(`--color-${tok}`) ?? "", pal.get(`--color-${s}`) ?? "");
        if (r === null || r < AA_TEXT) fails.push(`${tok}/${s}=${r?.toFixed(2)}`);
      }
    }
    expect(fails).toEqual([]);
  });
});

describe("q3-1 font stacks and error-row tint", () => {
  const body = blocks.find((b) => b.parents.length === 0 && selectorsOf(b.prelude).includes("body"));
  const mono = blocks.find((b) => selectorsOf(b.prelude).includes(".mono"));
  it("UI font stack starts with Segoe UI Variable Text and keeps the fallbacks", () => {
    const v = (body && declOf(body, "font-family")?.value) ?? "";
    expect(v.replace(/\s+/g, " ")).toMatch(/^"Segoe UI Variable Text",/);
    expect(v).toContain('"Segoe UI"');
    expect(v).toContain("-apple-system");
  });
  it("mono stack gains Cascadia Mono and keeps the fallbacks", () => {
    const v = (mono && declOf(mono, "font-family")?.value) ?? "";
    expect(v).toContain('"Cascadia Mono"');
    expect(v).toContain('"Cascadia Code"');
    expect(v).toContain("monospace");
  });
  it("no rule tints error rows (principle 1: colour only for abnormal state, never a row background)", () => {
    const tint = blocks.filter((b) => selectorsOf(b.prelude).some((s) => /(^|[\s>])tr\.err\b/.test(s)));
    expect(tint.map((b) => b.prelude)).toEqual([]);
  });
  it("reduced-motion, focus ring and tabular-nums rules are intact", () => {
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--color-accent\)/);
    expect(css).toMatch(/table\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  });
});
