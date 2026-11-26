/**
 * CS-53 acceptance — the Helm sidebar row behaves like the other kinds (design.md §2, R-53-2).
 * Planner-owned, READ-ONLY. Fails today: label is "Helm", no chevron, no Ctrl/middle-click new tab.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Sidebar from "./Sidebar";
import type { NavGroup, NavItem } from "../../lib/nav/tree";

const item = (id: string, label: string): NavItem => ({ id, label, target: { type: "resource", gvr: id }, namespaced: true });
const TREE: NavGroup[] = [{ id: "workloads", label: "Workloads", items: [item("apps/v1/deployments", "Deployments")], groups: [] }];

function mount(onOpen = vi.fn()) {
  render(
    <Sidebar
      tree={TREE}
      state={{ collapsed: false, expanded: ["workloads"] }}
      activeId={null}
      onState={vi.fn()}
      onOpen={vi.fn()}
      helm={{ active: false, onOpen }}
    />,
  );
  return onOpen;
}

describe("Sidebar — Helm row parity", () => {
  it("label is 'Helm releases' and the row has a chevron svg (aria-hidden)", () => {
    mount();
    const row = screen.getByTestId("nav-helm");
    expect(row.textContent).toContain("Helm releases");
    const chev = row.querySelector("svg");
    expect(chev).not.toBeNull();
    expect(chev?.getAttribute("aria-hidden")).toBe("true");
  });

  it("Ctrl/Cmd+click and middle-click open a NEW tab: onOpen({newTab:true})", () => {
    const onOpen = mount();
    fireEvent.click(screen.getByTestId("nav-helm"), { ctrlKey: true });
    fireEvent(screen.getByTestId("nav-helm"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(onOpen).toHaveBeenNthCalledWith(1, { newTab: true });
    expect(onOpen).toHaveBeenNthCalledWith(2, { newTab: true });
    expect(onOpen).toHaveBeenCalledTimes(2);
  });

  it("plain click opens the preview tab (no newTab)", () => {
    const onOpen = mount();
    fireEvent.click(screen.getByTestId("nav-helm"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0]?.[0]?.newTab).not.toBe(true);
  });
});
