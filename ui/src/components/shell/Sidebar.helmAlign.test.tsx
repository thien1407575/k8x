/**
 * cs-ui-q3 [red] slice q3-5 acceptance: one alignment grid in the sidebar
 * (principle 3). The Helm row sat ~4px right of the group labels (gap-1.5 vs
 * gap-1, plus a 2px transparent border-l). It must use the group header's
 * padding and gap and no left border; the active state is a fill, not a bar.
 * Planner-owned, READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import Sidebar from "./Sidebar";
import type { NavGroup, NavItem } from "../../lib/nav/tree";

const item = (id: string, label: string): NavItem => ({ id, label, target: { type: "resource", gvr: id }, namespaced: true });
const TREE: NavGroup[] = [{ id: "workloads", label: "Workloads", items: [item("apps/v1/deployments", "Deployments")], groups: [] }];
const pick = (cls: string, re: RegExp) =>
  cls
    .split(/\s+/)
    .filter((c) => re.test(c))
    .sort()
    .join(" ");

function mount(active: boolean) {
  render(
    <Sidebar
      tree={TREE}
      state={{ collapsed: false, expanded: ["workloads"] }}
      activeId={null}
      onState={vi.fn()}
      onOpen={vi.fn()}
      helm={{ active, onOpen: vi.fn() }}
    />,
  );
  const group = screen.getByTestId("nav-group-workloads").firstElementChild as HTMLElement;
  return { group: group.getAttribute("class") ?? "", helm: screen.getByTestId("nav-helm").getAttribute("class") ?? "" };
}

describe("Sidebar Helm row alignment (q3-5)", () => {
  it.each([[false], [true]])("same left padding and icon gap as a group header; no left border (active=%s)", (active) => {
    const { group, helm } = mount(active);
    expect(pick(helm, /^(pl|gap)-/)).toBe(pick(group, /^(pl|gap)-/));
    expect(helm.split(/\s+/).filter((c) => c.startsWith("border-l"))).toEqual([]);
  });
});
