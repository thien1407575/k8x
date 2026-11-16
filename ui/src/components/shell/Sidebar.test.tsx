/**
 * CS-21-1 acceptance - Sidebar component (DOM contract in ./Sidebar.tsx).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import Sidebar from "./Sidebar";
import type { NavGroup, NavItem } from "../../lib/nav/tree";
import type { NavState } from "../../lib/nav/navState";

const EVIL = '<img src=x onerror="alert(1)">';
const item = (id: string, label: string, namespaced = true): NavItem => ({
  id,
  label,
  target: id === "pods" ? { type: "pods" } : { type: "resource", gvr: id },
  namespaced,
});
const TREE: NavGroup[] = [
  { id: "cluster", label: "Cluster", items: [item("v1/nodes", "Nodes", false)], groups: [] },
  { id: "workloads", label: "Workloads", items: [item("pods", "Pods"), item("apps/v1/deployments", "Deployments")], groups: [] },
  { id: "custom", label: "Custom Resources", items: [], groups: [{ id: "crd:x.example.com", label: EVIL, items: [item("x.example.com/v1/things", "Thing")], groups: [] }] },
];
const OPEN: NavState = { collapsed: false, expanded: ["workloads"] };

function mount(over: Partial<{ state: NavState; activeId: string | null }> = {}) {
  const onState = vi.fn();
  const onOpen = vi.fn();
  render(<Sidebar tree={TREE} state={over.state ?? OPEN} activeId={over.activeId ?? null} onState={onState} onOpen={onOpen} />);
  return { onState, onOpen };
}
const tree = () => screen.getByRole("tree", { name: "Resource types" });

describe("Sidebar", () => {
  it("renders an accessible tree with the expanded group's items only", () => {
    mount();
    expect(screen.getByRole("navigation", { name: "Resources" })).toBe(screen.getByTestId("nav-sidebar"));
    expect(screen.getByTestId("nav-group-workloads").getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByTestId("nav-group-cluster").getAttribute("aria-expanded")).toBe("false");
    expect(screen.getByTestId("nav-item-pods").textContent).toContain("Pods");
    expect(screen.queryByTestId("nav-item-v1/nodes")).toBeNull();
  });

  it("marks the active item aria-current=page", () => {
    mount({ activeId: "apps/v1/deployments" });
    expect(screen.getByTestId("nav-item-apps/v1/deployments").getAttribute("aria-current")).toBe("page");
    expect(screen.getByTestId("nav-item-pods").hasAttribute("aria-current")).toBe(false);
  });

  it("click on an item opens it; click on a group toggles it", () => {
    const { onOpen, onState } = mount();
    fireEvent.click(screen.getByTestId("nav-item-apps/v1/deployments"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe("apps/v1/deployments");
    fireEvent.click(screen.getByTestId("nav-group-cluster"));
    expect(onState).toHaveBeenCalledWith({ collapsed: false, expanded: ["workloads", "cluster"] });
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("roving tabindex: exactly one treeitem is tabbable; arrows move focus; Enter opens", () => {
    const { onOpen } = mount();
    const tabbable = () => within(tree()).getAllByRole("treeitem").filter((e) => e.getAttribute("tabindex") === "0");
    expect(tabbable()).toHaveLength(1);
    tabbable()[0].focus();
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowDown" });
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByTestId("nav-item-pods"));
    expect(tabbable()).toHaveLength(1);
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: "Enter" });
    expect(onOpen.mock.calls[0][0].id).toBe("pods");
  });

  it("ArrowRight on a collapsed group asks to expand it", () => {
    const { onState } = mount();
    screen.getByTestId("nav-group-cluster").focus();
    fireEvent.keyDown(screen.getByTestId("nav-group-cluster"), { key: "ArrowRight" });
    expect(onState).toHaveBeenCalledWith({ collapsed: false, expanded: ["workloads", "cluster"] });
  });

  it("labels are text only (cluster data never becomes HTML)", () => {
    mount({ state: { collapsed: false, expanded: ["custom"] } });
    expect(screen.getByTestId("nav-group-crd:x.example.com").textContent).toContain(EVIL);
    expect(document.querySelector("img")).toBeNull();
  });

  it("toggle button collapses to a rail with no tree, and back", () => {
    const { onState } = mount();
    const btn = screen.getByTestId("nav-toggle");
    expect(btn.getAttribute("aria-label")).toBe("Hide sidebar");
    expect(btn.getAttribute("aria-expanded")).toBe("true");
    fireEvent.click(btn);
    expect(onState).toHaveBeenCalledWith({ collapsed: true, expanded: ["workloads"] });
  });

  it("collapsed: only the rail and the Show button are rendered", () => {
    const { onState } = mount({ state: { collapsed: true, expanded: ["workloads"] } });
    expect(screen.getByTestId("nav-rail")).toBeTruthy();
    expect(screen.queryByRole("tree")).toBeNull();
    const btn = screen.getByTestId("nav-toggle");
    expect(btn.getAttribute("aria-label")).toBe("Show sidebar");
    expect(btn.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(btn);
    expect(onState).toHaveBeenCalledWith({ collapsed: false, expanded: ["workloads"] });
  });

  it("icons are aria-hidden SVG", () => {
    mount();
    const svgs = screen.getByTestId("nav-sidebar").querySelectorAll("svg");
    expect(svgs.length).toBeGreaterThan(0);
    svgs.forEach((s) => expect(s.getAttribute("aria-hidden")).toBe("true"));
  });
});
