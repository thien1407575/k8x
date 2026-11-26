/**
 * cs-45 [red] acceptance — neutral sidebar chrome (critique §3 Chrome: the marker used
 * the accent colour). Group colour squares keep `data-testid="nav-kind-dot"` (CS-26),
 * but are rounded squares, not circles; the active-row marker is neutral
 * (`border-fg`/`border-border2`), never `border-accent`. Planner-owned, READ-ONLY.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import Sidebar from "./Sidebar";
import type { NavGroup, NavItem } from "../../lib/nav/tree";

const item = (id: string, label: string): NavItem => ({ id, label, target: { type: "resource", gvr: id }, namespaced: true });
const TREE: NavGroup[] = [{ id: "network", label: "Network", items: [item("v1/services", "Services")], groups: [] }];

function mount(activeId: string | null) {
  render(
    <Sidebar tree={TREE} state={{ collapsed: false, expanded: ["network"] }} activeId={activeId} onState={vi.fn()} onOpen={vi.fn()} />,
  );
}
const cls = (el: Element) => (el.getAttribute("class") ?? "").split(/\s+/);

describe("Sidebar neutral chrome (cs-45)", () => {
  it("group colour marker is a rounded square, not a circle", () => {
    mount(null);
    const dot = within(screen.getByTestId("nav-item-v1/services")).getByTestId("nav-kind-dot");
    expect(cls(dot)).not.toContain("rounded-full");
    expect(cls(dot)).toContain("rounded-sm");
  });

  it("the active row marker never uses the accent colour", () => {
    mount("v1/services");
    const row = screen.getByTestId("nav-item-v1/services");
    expect(cls(row)).not.toContain("border-accent");
    expect(cls(row)).not.toContain("bg-accent");
    expect(cls(row).some((c) => c === "border-fg" || c === "border-border2")).toBe(true);
  });
});
