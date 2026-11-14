/**
 * cs-ui-q2 acceptance (folded into CS-06b-2c-2; openspec/changes/
 * cs-06b-2c-2-autocomplete-views/design.md §Type scale) — a fixed rem type
 * scale as `@theme` tokens (Tailwind v4: the `--text-*` namespace IS the
 * font-size scale, so `text-xs` etc. resolve to these), compact density with
 * line-heights, `body` on the base token, and no ad-hoc `text-[NNpx]` in
 * production components (ui-quality.md §2; checklist item 8).
 *
 * jsdom applies no stylesheet: `index.css` is read as raw text (as
 * `index.css.test.ts`), components as raw source.
 */
import { describe, expect, it } from "vitest";
import css from "./index.css?raw";
import { parseCss } from "./testing/cssRules";

const STEPS = ["2xs", "xs", "sm", "base", "lg"] as const;
const blocks = parseCss(css);
const theme = blocks.find((b) => b.prelude === "@theme");
const decl = (prop: string) => theme?.decls.find((d) => d.prop === prop)?.value;
const rem = (prop: string): number => {
  const m = /^(\d+(?:\.\d+)?)rem$/.exec(decl(prop) ?? "");
  return m === null ? Number.NaN : Number(m[1]);
};

describe("type scale tokens (cs-ui-q2)", () => {
  it("@theme defines --text-2xs/xs/sm/base/lg in rem, strictly ascending", () => {
    expect(theme).toBeDefined();
    const sizes = STEPS.map((s) => rem(`--text-${s}`));
    for (const [i, size] of sizes.entries()) expect(size, STEPS[i]).toBeGreaterThan(0);
    for (let i = 1; i < sizes.length; i += 1) expect(sizes[i], STEPS[i]).toBeGreaterThan(sizes[i - 1]);
  });

  it("consecutive steps keep a ratio of about 1.125-1.2 (accepted range 1.10-1.20) and sm is the 13px body (0.8125rem)", () => {
    const sizes = STEPS.map((s) => rem(`--text-${s}`));
    for (let i = 1; i < sizes.length; i += 1) {
      const ratio = sizes[i] / sizes[i - 1];
      expect(ratio, `${STEPS[i]}/${STEPS[i - 1]}`).toBeGreaterThanOrEqual(1.1);
      expect(ratio, `${STEPS[i]}/${STEPS[i - 1]}`).toBeLessThanOrEqual(1.2);
    }
    expect(rem("--text-sm")).toBe(0.8125);
  });

  it("every step has a unitless compact line-height token (1.2-1.6)", () => {
    for (const s of STEPS) {
      const v = decl(`--text-${s}--line-height`);
      expect(v, s).toMatch(/^\d(?:\.\d+)?$/);
      expect(Number(v), s).toBeGreaterThanOrEqual(1.2);
      expect(Number(v), s).toBeLessThanOrEqual(1.6);
    }
  });

  it("body takes its size from the base token, never a raw px value", () => {
    const sizes = blocks.filter((b) => b.prelude === "body").map((b) => b.decls.find((d) => d.prop === "font-size")?.value);
    expect(sizes).toContain("var(--text-sm)");
    for (const v of sizes) if (v !== undefined) expect(v).not.toMatch(/px$/);
  });
});

const sources = import.meta.glob(["./**/*.tsx", "!./**/*.test.tsx", "!./testing/**"], {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

describe("no ad-hoc font sizes in components (cs-ui-q2)", () => {
  it("scans the production components", () => {
    const files = Object.keys(sources);
    for (const f of ["./App.tsx", "./components/FilterBar.tsx", "./components/PodsTable.tsx", "./components/palette/CommandPalette.tsx"]) {
      expect(files).toContain(f);
    }
    expect(files.some((f) => f.includes(".test."))).toBe(false);
  });

  it("no `text-[<number>px|rem|em]` utility and no inline px font-size", () => {
    const offenders: string[] = [];
    for (const [file, code] of Object.entries(sources)) {
      code.split(/\r?\n/).forEach((line, i) => {
        if (/text-\[\s*\d*\.?\d+\s*(?:px|rem|em)\s*\]/.test(line) || /fontSize\s*:\s*["'`]?\d/.test(line)) {
          offenders.push(`${file}:${i + 1}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
