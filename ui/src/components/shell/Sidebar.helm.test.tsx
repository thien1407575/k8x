/**
 * CS-33 slice 33-3a acceptance - the "Helm" sidebar entry (ui-ux.md section 1: after
 * Workloads/Config). Planner-owned - READ-ONLY for implementers.
 *
 * `buildNavTree` stays frozen (its tests pin the tree). Instead `Sidebar` gets ONE new optional
 * prop and renders one extra row; absent prop = exactly the previous DOM:
 *   helm?: { active: boolean; onOpen: () => void }
 * Row: `<li role="treeitem" data-testid="nav-helm" aria-current="page" when active>`; label
 * "Helm" as plain text; click or Enter calls `helm.onOpen()` (never `onOpen(item)`); it takes part
 * in the roving tabindex (still exactly ONE treeitem with tabIndex 0). Rendered only when the
 * sidebar is expanded (the collapsed rail keeps its single toggle button).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Sidebar from "./Sidebar";
import type { NavGroup, NavItem } from "../../lib/nav/tree";

const item = (id: string, label: string): NavItem => ({ id, label, target: { type: "resource", gvr: id }, namespaced: true });
const TREE: NavGroup[] = [{ id: "workloads", label: "Workloads", items: [item("apps/v1/deployments", "Deployments")], groups: [] }];

function mount(helm?: { active: boolean; onOpen: () => void }, collapsed = false) {
  const onOpen = vi.fn();
  render(
    <Sidebar tree={TREE} state={{ collapsed, expanded: ["workloads"] }} activeId={null} onState={vi.fn()} onOpen={onOpen} helm={helm} />,
  );
  return onOpen;
}

describe("Sidebar - Helm entry (CS-33)", () => {
  it("absent prop: no Helm row", () => {
    mount(undefined);
    expect(screen.queryByTestId("nav-helm")).toBeNull();
  });

  it("renders a Helm treeitem with plain-text label after the resource groups", () => {
    mount({ active: false, onOpen: vi.fn() });
    const row = screen.getByTestId("nav-helm");
    expect(row.getAttribute("role")).toBe("treeitem");
    expect(row.textContent).toContain("Helm");
    const all = screen.getAllByRole("treeitem");
    expect(all[all.length - 1]).toBe(row);
    expect(row.getAttribute("aria-current")).not.toBe("page");
  });

  it("active: aria-current=page", () => {
    mount({ active: true, onOpen: vi.fn() });
    expect(screen.getByTestId("nav-helm").getAttribute("aria-current")).toBe("page");
  });

  it("click and Enter call helm.onOpen, not the resource onOpen", () => {
    const helmOpen = vi.fn();
    const onOpen = mount({ active: false, onOpen: helmOpen });
    fireEvent.click(screen.getByTestId("nav-helm"));
    fireEvent.keyDown(screen.getByTestId("nav-helm"), { key: "Enter" });
    expect(helmOpen).toHaveBeenCalledTimes(2);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("keeps exactly one treeitem in the tab order", () => {
    mount({ active: false, onOpen: vi.fn() });
    const zero = screen.getAllByRole("treeitem").filter((e) => e.getAttribute("tabindex") === "0");
    expect(zero).toHaveLength(1);
  });

  it("collapsed rail: no Helm row, still one toggle button", () => {
    mount({ active: false, onOpen: vi.fn() }, true);
    expect(screen.queryByTestId("nav-helm")).toBeNull();
    expect(screen.getByTestId("nav-toggle")).toBeTruthy();
  });
});
