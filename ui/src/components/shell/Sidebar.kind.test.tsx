/**
 * CS-26-2 acceptance - Sidebar group colour dots (additive to Sidebar.test.tsx).
 * R-26-1/R-26-2: every item row has a 6px dot in its sidebar group's colour.
 * Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import Sidebar from "./Sidebar";
import type { NavGroup, NavItem } from "../../lib/nav/tree";
import { kindMetaOfGvr } from "../../lib/nav/kindMeta";

const item = (id: string, label: string, namespaced = true): NavItem => ({
  id,
  label,
  target: id === "pods" ? { type: "pods" } : { type: "resource", gvr: id },
  namespaced,
});
const TREE: NavGroup[] = [
  {
    id: "workloads",
    label: "Workloads",
    items: [item("pods", "Pods"), item("apps/v1/deployments", "Deployments")],
    groups: [],
  },
  { id: "network", label: "Network", items: [item("v1/services", "Services")], groups: [] },
  {
    id: "custom",
    label: "Custom Resources",
    items: [],
    groups: [
      {
        id: "crd:cert-manager.io",
        label: "cert-manager.io",
        items: [item("cert-manager.io/v1/certificates", "Certificate")],
        groups: [],
      },
    ],
  },
];

function mount(activeId: string | null = null) {
  render(
    <Sidebar
      tree={TREE}
      state={{ collapsed: false, expanded: ["workloads", "network", "custom", "crd:cert-manager.io"] }}
      activeId={activeId}
      onState={vi.fn()}
      onOpen={vi.fn()}
    />,
  );
}

describe("Sidebar - kind colours (CS-26)", () => {
  it("every item row has a decorative dot carrying its group colour token; the label text stays", () => {
    mount();
    const cases: [string, string][] = [
      ["nav-item-pods", "v1/pods"],
      ["nav-item-apps/v1/deployments", "apps/v1/deployments"],
      ["nav-item-v1/services", "v1/services"],
      ["nav-item-cert-manager.io/v1/certificates", "cert-manager.io/v1/certificates"],
    ];
    for (const [testId, gvr] of cases) {
      const row = screen.getByTestId(testId);
      expect(row.getAttribute("data-kind-color"), testId).toBe(kindMetaOfGvr(gvr).colorVar);
      const dot = within(row).getByTestId("nav-kind-dot");
      expect(dot.getAttribute("aria-hidden")).toBe("true");
      expect(dot.textContent).toBe("");
    }
    expect(screen.getByTestId("nav-item-apps/v1/deployments").textContent).toContain("Deployments");
  });

  it("deployments and services are visibly different colours", () => {
    mount();
    expect(screen.getByTestId("nav-item-apps/v1/deployments").getAttribute("data-kind-color")).not.toBe(
      screen.getByTestId("nav-item-v1/services").getAttribute("data-kind-color"),
    );
  });

  it("items of one group share the group colour; nested CRD groups use the custom colour", () => {
    mount();
    const color = (id: string) => screen.getByTestId(id).getAttribute("data-kind-color");
    expect(color("nav-item-pods")).toBe("--color-group-workloads");
    expect(color("nav-item-apps/v1/deployments")).toBe("--color-group-workloads");
    expect(color("nav-item-v1/services")).toBe("--color-group-network");
    expect(color("nav-item-cert-manager.io/v1/certificates")).toBe("--color-group-custom");
  });

  it("the dot is painted from the token (var(), never a literal colour)", () => {
    mount();
    const dot = within(screen.getByTestId("nav-item-v1/services")).getByTestId("nav-kind-dot");
    expect(dot.getAttribute("style") ?? "").toContain("var(--color-group-network)");
  });

  it("the active item keeps aria-current and its dot", () => {
    mount("v1/services");
    const row = screen.getByTestId("nav-item-v1/services");
    expect(row.getAttribute("aria-current")).toBe("page");
    expect(within(row).getByTestId("nav-kind-dot")).toBeTruthy();
  });
});
