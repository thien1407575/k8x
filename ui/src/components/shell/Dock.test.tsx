/**
 * CS-26-6 acceptance - DockHeader + DockRail + overlay CSS (ui-ux.md "Panels",
 * feature.md F4). Planner-owned - READ-ONLY for implementers.
 *
 * Esc-returns-focus and the 150/400 ms timers need the App wiring: they are
 * pinned in `App.dock.test.tsx`.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import css from "../../index.css?raw";
import { parseCss, selectorsOf, declOf } from "../../testing/cssRules";
import DockHeader from "./DockHeader";
import DockRail from "./DockRail";
import type { DockId } from "../../lib/shell/dock";

const NAMES: Record<DockId, string> = { left: "Resources", bottom: "Terminal · Logs", right: "Inspector" };
const DOCKS: DockId[] = ["left", "bottom", "right"];

describe("DockHeader (CS-26-6)", () => {
  it.each(DOCKS)("%s: Pin toggle has aria-pressed and a Pin/Unpin label; Hide has its own label", (dock) => {
    const label = NAMES[dock];
    const { rerender } = render(
      <DockHeader dock={dock} label={label} pinned onTogglePin={() => undefined} onHide={() => undefined} />,
    );
    const header = screen.getByTestId(`dock-header-${dock}`);
    const pin = within(header).getByRole("button", { name: `Unpin ${label}` });
    expect(pin.getAttribute("aria-pressed")).toBe("true");
    expect(pin.getAttribute("data-testid")).toBe(`dock-pin-${dock}`);
    expect(pin.getAttribute("type")).toBe("button");
    const hide = within(header).getByRole("button", { name: `Hide ${label}` });
    expect(hide.getAttribute("data-testid")).toBe(`dock-hide-${dock}`);
    expect(hide.getAttribute("type")).toBe("button");

    rerender(<DockHeader dock={dock} label={label} pinned={false} onTogglePin={() => undefined} onHide={() => undefined} />);
    const unpinned = within(screen.getByTestId(`dock-header-${dock}`)).getByRole("button", { name: `Pin ${label}` });
    expect(unpinned.getAttribute("aria-pressed")).toBe("false");
  });

  it("the buttons call their handlers once per click", () => {
    const onTogglePin = vi.fn();
    const onHide = vi.fn();
    render(<DockHeader dock="bottom" label={NAMES.bottom} pinned onTogglePin={onTogglePin} onHide={onHide} />);
    fireEvent.click(screen.getByTestId("dock-pin-bottom"));
    expect(onTogglePin).toHaveBeenCalledTimes(1);
    expect(onHide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId("dock-hide-bottom"));
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onTogglePin).toHaveBeenCalledTimes(1);
  });

  it("exactly two buttons (no extra Tab stops) and icons are SVG, aria-hidden, no emoji text", () => {
    render(<DockHeader dock="right" label={NAMES.right} pinned onTogglePin={() => undefined} onHide={() => undefined} />);
    const header = screen.getByTestId("dock-header-right");
    expect(within(header).getAllByRole("button")).toHaveLength(2);
    for (const svg of Array.from(header.querySelectorAll("svg"))) expect(svg.getAttribute("aria-hidden")).toBe("true");
    expect(header.textContent ?? "").not.toMatch(/\p{Extended_Pictographic}/u);
  });
});

describe("DockRail (CS-26-6)", () => {
  const items = [
    { id: "a", label: "Alpha" },
    { id: "b", label: "Beta" },
  ];
  const noop = () => undefined;

  it("renders nothing when the panel is docked", () => {
    render(<DockRail dock="bottom" label={NAMES.bottom} mode="docked" items={items} onShow={noop} onItem={noop} onHover={noop} />);
    expect(screen.queryByTestId("dock-rail-bottom")).toBeNull();
  });

  it.each(["hidden", "auto"] as const)("%s: renders nothing when the panel has no items (no rail for an empty panel)", (mode) => {
    render(<DockRail dock="right" label={NAMES.right} mode={mode} items={[]} onShow={noop} onItem={noop} onHover={noop} />);
    expect(screen.queryByTestId("dock-rail-right")).toBeNull();
    expect(screen.queryByRole("group", { name: "Inspector rail" })).toBeNull();
  });

  it("hidden: a labelled group with Show <Panel> first, then one button per item in order", () => {
    const onShow = vi.fn();
    const onItem = vi.fn();
    render(<DockRail dock="bottom" label={NAMES.bottom} mode="hidden" items={items} onShow={onShow} onItem={onItem} onHover={noop} />);
    const rail = screen.getByRole("group", { name: `${NAMES.bottom} rail` });
    expect(rail.getAttribute("data-testid")).toBe("dock-rail-bottom");
    const names = within(rail)
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual([`Show ${NAMES.bottom}`, "Alpha", "Beta"]);
    fireEvent.click(screen.getByTestId("dock-show-bottom"));
    expect(onShow).toHaveBeenCalledTimes(1);
    fireEvent.click(within(rail).getByRole("button", { name: "Beta" }));
    expect(onItem).toHaveBeenCalledWith("b");
    expect(onItem).toHaveBeenCalledTimes(1);
  });

  it("auto: only the item buttons, never a Show button (hover/peek restores it)", () => {
    render(<DockRail dock="left" label={NAMES.left} mode="auto" items={items} onShow={noop} onItem={noop} onHover={noop} />);
    const rail = screen.getByRole("group", { name: "Resources rail" });
    expect(within(rail).queryByRole("button", { name: /^Show / })).toBeNull();
    expect(screen.queryByTestId("dock-show-left")).toBeNull();
    expect(within(rail).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Alpha", "Beta"]);
  });

  it("left rail carries one button per group colour name (accessible name = group label)", () => {
    const groups = ["Cluster", "Workloads", "Config", "Network", "Storage", "Access", "Custom"].map((label) => ({
      id: label.toLowerCase(),
      label,
    }));
    render(<DockRail dock="left" label={NAMES.left} mode="auto" items={groups} onShow={noop} onItem={noop} onHover={noop} />);
    const rail = screen.getByTestId("dock-rail-left");
    expect(within(rail).getAllByRole("button")).toHaveLength(7);
    for (const g of groups) expect(within(rail).getByRole("button", { name: g.label })).toBeTruthy();
  });

  it("reports mouse enter / leave on the rail (timers live in App)", () => {
    const onHover = vi.fn();
    render(<DockRail dock="bottom" label={NAMES.bottom} mode="auto" items={items} onShow={noop} onItem={noop} onHover={onHover} />);
    const rail = screen.getByTestId("dock-rail-bottom");
    fireEvent.mouseEnter(rail);
    expect(onHover).toHaveBeenLastCalledWith(true);
    fireEvent.mouseLeave(rail);
    expect(onHover).toHaveBeenLastCalledWith(false);
    expect(onHover).toHaveBeenCalledTimes(2);
  });
});

describe("overlay CSS (index.css) and reduced motion (CS-26-6)", () => {
  const blocks = parseCss(css);
  const overlay = blocks.filter(
    (b) => !b.prelude.startsWith("@") && selectorsOf(b.prelude).some((s) => s === ".dock-overlay" || s.startsWith(".dock-overlay")),
  );

  it("defines a .dock-overlay rule with a slide transition of at most 120 ms", () => {
    expect(overlay.length).toBeGreaterThan(0);
    const transitions = overlay.flatMap((b) => b.decls).filter((d) => d.prop === "transition" || d.prop === "transition-duration");
    expect(transitions.length).toBeGreaterThan(0);
    for (const d of transitions) {
      for (const m of d.value.matchAll(/(\d+(?:\.\d+)?)(ms|s)\b/g)) {
        const ms = m[2] === "s" ? parseFloat(m[1]) * 1000 : parseFloat(m[1]);
        expect(ms, d.value).toBeLessThanOrEqual(120);
      }
    }
    expect(overlay.some((b) => declOf(b, "transform") !== undefined || declOf(b, "translate") !== undefined)).toBe(true);
  });

  it("the global reduced-motion block still strips transform transitions (the slide is off under reduce)", () => {
    const rm = blocks.filter((b) => b.parents.includes("@media (prefers-reduced-motion: reduce)"));
    const rule = rm.find((b) => selectorsOf(b.prelude).includes("*") && declOf(b, "transition-property")?.important === true);
    expect(rule, "important `*` transition-property rule in the reduced-motion block").toBeDefined();
    const props = (declOf(rule!, "transition-property")?.value ?? "").split(",").map((p) => p.trim());
    expect(props).not.toContain("transform");
    expect(props).not.toContain("translate");
    // The overlay must not opt out with its own !important transition.
    for (const d of overlay.flatMap((b) => b.decls)) {
      if (d.prop.startsWith("transition")) expect(d.important, d.prop).toBe(false);
    }
  });

  it("uses tokens only: no literal colour in the overlay rules", () => {
    for (const d of overlay.flatMap((b) => b.decls)) expect(d.value, d.prop).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/);
  });
});
