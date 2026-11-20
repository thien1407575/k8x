/**
 * CS-26-4 acceptance - Sidebar open modifiers (design.md R-26-7, ui-ux.md "Sidebar").
 * Click / Enter = preview open; Ctrl/Cmd+click and middle-click = `{ newTab: true }`.
 * Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Sidebar from "./Sidebar";
import type { NavGroup, NavItem } from "../../lib/nav/tree";

const item = (id: string, label: string): NavItem => ({
  id,
  label,
  target: id === "pods" ? { type: "pods" } : { type: "resource", gvr: id },
  namespaced: true,
});
const TREE: NavGroup[] = [
  { id: "workloads", label: "Workloads", items: [item("pods", "Pods"), item("apps/v1/deployments", "Deployments")], groups: [] },
];

function mount() {
  const onOpen = vi.fn();
  render(
    <Sidebar
      tree={TREE}
      state={{ collapsed: false, expanded: ["workloads"] }}
      activeId={null}
      onState={vi.fn()}
      onOpen={onOpen}
    />,
  );
  return onOpen;
}

const row = () => screen.getByTestId("nav-item-apps/v1/deployments");
const optsOf = (onOpen: ReturnType<typeof vi.fn>, call = 0) => onOpen.mock.calls[call][1] as { newTab?: boolean } | undefined;

describe("Sidebar - open modifiers (CS-26-4)", () => {
  it("a plain click opens in the preview: onOpen(item) without newTab", () => {
    const onOpen = mount();
    fireEvent.click(row());
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe("apps/v1/deployments");
    expect(optsOf(onOpen)?.newTab).not.toBe(true);
  });

  it("Ctrl+click opens a new tab", () => {
    const onOpen = mount();
    fireEvent.click(row(), { ctrlKey: true });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe("apps/v1/deployments");
    expect(optsOf(onOpen)).toEqual({ newTab: true });
  });

  it("Cmd+click (metaKey) opens a new tab", () => {
    const onOpen = mount();
    fireEvent.click(row(), { metaKey: true });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(optsOf(onOpen)).toEqual({ newTab: true });
  });

  it("middle-click (auxclick, button 1) opens a new tab exactly once", () => {
    const onOpen = mount();
    fireEvent(row(), new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen.mock.calls[0][0].id).toBe("apps/v1/deployments");
    expect(optsOf(onOpen)).toEqual({ newTab: true });
  });

  it("Enter on a focused row stays a preview open", () => {
    const onOpen = mount();
    fireEvent.keyDown(row(), { key: "Enter" });
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(optsOf(onOpen)?.newTab).not.toBe(true);
  });

  it("the tooltip keeps the label and mentions the new-tab gesture", () => {
    mount();
    const title = row().getAttribute("title") ?? "";
    expect(title).toContain("Deployments");
    expect(title).toMatch(/new tab/i);
  });
});
