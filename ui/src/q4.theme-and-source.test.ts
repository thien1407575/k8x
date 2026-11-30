/**
 * cs-ui-q4 q4-1 / q4-5 / q4-6 [red] — stylesheet, label and empty-value contracts (defects 5, 7, 8).
 * - q4-1: scrollbars lose their arrow buttons (`scrollbar-width: thin` next to the themed `scrollbar-color`,
 *   plus a hidden `::-webkit-scrollbar-button`); `index.css.test.ts` keeps pinning `scrollbar-color` and the
 *   thumb contrast, so those stay;
 * - q4-5: `displayCell` maps the kubectl placeholders `<none>` / `<unset>` to the empty glyph (display only;
 *   `NONE_TEXT` / `cellText` stay kubectl-style for sort and filter);
 * - q4-6: Nodes usage headers read `CPU` / `MEM` (the source stays in the title).
 * Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import css from "./index.css?raw";
import appSource from "./App.tsx?raw";
import { declOf, parseCss, selectorsOf } from "./testing/cssRules";
import { AA_NON_TEXT, contrastRatio } from "./lib/theme/contrast";
import { EMPTY_GLYPH, displayCell } from "./lib/table/emptyGlyph";
import { NONE_TEXT } from "./lib/discovery/table";

const blocks = parseCss(css);

describe("scrollbars have no arrow buttons (defect 7, q4-1)", () => {
  it("scrollbar-width: thin sits in the same rule family as scrollbar-color", () => {
    const withWidth = blocks.filter((b) => declOf(b, "scrollbar-width")?.value === "thin");
    expect(withWidth.length, "a block declaring scrollbar-width: thin").toBeGreaterThan(0);
    expect(withWidth.some((b) => declOf(b, "scrollbar-color") !== undefined || b.prelude === ":root")).toBe(true);
  });

  it("::-webkit-scrollbar-button is hidden", () => {
    const btn = blocks.find((b) => selectorsOf(b.prelude).some((s) => s.includes("::-webkit-scrollbar-button")));
    expect(btn, "::-webkit-scrollbar-button rule").toBeDefined();
    expect(declOf(btn as (typeof blocks)[number], "display")?.value).toBe("none");
  });

  it("guard: scrollbar-color and the webkit thumb rule stay (index.css.test.ts pins them)", () => {
    expect(blocks.some((b) => declOf(b, "scrollbar-color") !== undefined)).toBe(true);
    expect(blocks.some((b) => selectorsOf(b.prelude).some((s) => s.includes("::-webkit-scrollbar-thumb")))).toBe(true);
  });
});

describe("displayCell maps kubectl placeholders to the empty glyph (defect 5, q4-5)", () => {
  it.each(["<none>", "<unset>", "<None>", " <none> "])("%s renders the glyph", (raw) => {
    expect(displayCell(raw)).toBe(EMPTY_GLYPH);
  });

  it("real text is untouched; the kubectl constant used for sort/filter is unchanged", () => {
    expect(displayCell("3d4h")).toBe("3d4h");
    expect(displayCell("0")).toBe("0");
    expect(displayCell("none")).toBe("none");
    expect(NONE_TEXT).toBe("<none>");
  });
});

describe("Nodes usage headers (defect 5, q4-6)", () => {
  it("App.tsx labels the columns CPU / MEM and keeps the source in the title", () => {
    expect(appSource).not.toContain('label: "CPU (metrics-server)"');
    expect(appSource).not.toContain('label: "MEM (metrics-server)"');
    expect(appSource).toMatch(/id: "cpu", label: "CPU", title: "Current CPU usage · source: metrics-server"/);
    expect(appSource).toMatch(/id: "mem", label: "MEM", title: "Current memory working set · source: metrics-server"/);
  });
});

describe("dark group dots (defect 8, q4-6) — token values are not the cause", () => {
  it("guard: every group token is >= 3:1 against the dark sidebar surfaces, storage included", () => {
    const theme = blocks.find((b) => b.prelude === "@theme");
    const get = (name: string) => declOf(theme as (typeof blocks)[number], name)?.value ?? "";
    for (const group of ["cluster", "workloads", "config", "network", "storage", "access", "custom", "neutral"]) {
      for (const surface of ["--color-bg", "--color-bg2", "--color-panel", "--color-panel2"]) {
        const r = contrastRatio(get(`--color-group-${group}`), get(surface));
        expect(r, `${group}/${surface}`).not.toBeNull();
        expect(r as number, `${group}/${surface}`).toBeGreaterThanOrEqual(AA_NON_TEXT);
      }
    }
  });
});
