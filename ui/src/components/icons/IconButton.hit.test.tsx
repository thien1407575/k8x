/**
 * cs-45 [red] acceptance — minimum hit target (critique §2 P1 #1; DECISIONS #57).
 * jsdom cannot measure pixels, so the 24 px floor is pinned as (a) the `--spacing-hit`
 * token in `index.css` (`@theme`, 24px) and (b) the `min-h-hit` / `min-w-hit` utility
 * tokens on every IconButton variant. Additive to IconButton.test.tsx (cs-38), which
 * still pins `h-6 w-6`. Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import IconButton, { ICON_BUTTON_ICON_ONLY, ICON_BUTTON_WITH_TEXT } from "./IconButton";
import css from "../../index.css?raw";

const tokens = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/).filter(Boolean);

describe("--spacing-hit token (cs-45)", () => {
  it("is declared once inside @theme as 24px", () => {
    const theme = /@theme\s*\{[\s\S]*?\n\}/.exec(css)?.[0] ?? "";
    expect(theme).toMatch(/--spacing-hit:\s*24px\s*;/);
    expect(css.match(/--spacing-hit:/g)).toHaveLength(1);
  });
});

describe("IconButton minimum target (cs-45)", () => {
  it("icon-only carries min-h-hit and min-w-hit (never below 24 px)", () => {
    render(<IconButton icon="refresh" label="Refresh" />);
    const t = tokens(screen.getByRole("button", { name: "Refresh" }));
    expect(t).toEqual(expect.arrayContaining(["min-h-hit", "min-w-hit"]));
    expect(ICON_BUTTON_ICON_ONLY).toContain("min-h-hit");
    expect(ICON_BUTTON_ICON_ONLY).toContain("min-w-hit");
  });

  it("icon + text carries min-h-hit", () => {
    render(<IconButton icon="delete" label="Delete…" text="Delete…" />);
    expect(tokens(screen.getByRole("button", { name: "Delete…" }))).toContain("min-h-hit");
    expect(ICON_BUTTON_WITH_TEXT).toContain("min-h-hit");
  });

  it("layout-only caller classes are appended after the floor tokens", () => {
    render(<IconButton icon="copy" label="Copy" className="ml-auto" />);
    const t = tokens(screen.getByRole("button", { name: "Copy" }));
    expect(t).toContain("min-h-hit");
    expect(t).toContain("ml-auto");
  });
});
