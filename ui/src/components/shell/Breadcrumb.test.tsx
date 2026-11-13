/**
 * CS-16b acceptance — titlebar breadcrumb (ui-shell §5.1 UXR-27, §9, §10;
 * DOM contract in ./Breadcrumb.tsx; openspec/changes/cs-16b-resource-goto/design.md).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import Breadcrumb from "./Breadcrumb";
import type { Crumb } from "../../lib/commands/breadcrumb";

const EVIL = '<img src=x onerror="alert(1)">';

const CRUMBS: Crumb[] = [
  { level: "cluster", text: "prod-eu-west", request: { id: "workbench.switchContext", args: {} } },
  { level: "namespace", text: "checkout", request: { id: "workbench.showPalette", args: { text: ":ns ", gvr: "apps/v1/deployments" } } },
  { level: "kind", text: "deployments", request: { id: "workbench.showPalette", args: { text: "", namespace: "checkout" } } },
];

describe("Breadcrumb", () => {
  it("renders nothing without crumbs", () => {
    const { container } = render(<Breadcrumb crumbs={[]} onRun={vi.fn()} />);
    expect(container.firstChild).toBeNull();
  });

  it("is a labelled nav with one button per level, in order, separated by ▸", () => {
    render(<Breadcrumb crumbs={CRUMBS} onRun={vi.fn()} />);
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(nav.getAttribute("data-testid")).toBe("breadcrumb");
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["prod-eu-west", "checkout", "deployments"]);
    expect(buttons.map((b) => b.getAttribute("data-testid"))).toEqual([
      "breadcrumb-cluster",
      "breadcrumb-namespace",
      "breadcrumb-kind",
    ]);
    expect(buttons[1].getAttribute("aria-label")).toBe("Change namespace: checkout");
    expect(buttons.every((b) => b.getAttribute("type") === "button")).toBe(true);
    // cs-ui-q1 supersede S3 (design.md §Superseded tests): separators are chevron SVG icons, not the ▸ glyph.
    const seps = nav.querySelectorAll('svg[aria-hidden="true"]');
    expect(seps).toHaveLength(2);
    expect(Array.from(seps).every((s) => s.getAttribute("data-icon") === "chevron-right")).toBe(true);
    expect(nav.textContent).not.toContain("▸");
  });

  it("each level runs its request", () => {
    const onRun = vi.fn();
    render(<Breadcrumb crumbs={CRUMBS} onRun={onRun} />);
    fireEvent.click(screen.getByTestId("breadcrumb-namespace"));
    expect(onRun).toHaveBeenLastCalledWith({ id: "workbench.showPalette", args: { text: ":ns ", gvr: "apps/v1/deployments" } });
    fireEvent.click(screen.getByTestId("breadcrumb-cluster"));
    expect(onRun).toHaveBeenLastCalledWith({ id: "workbench.switchContext", args: {} });
    expect(onRun).toHaveBeenCalledTimes(2);
  });

  it("hostile cluster names render as text only", () => {
    render(
      <Breadcrumb
        crumbs={[{ level: "cluster", text: EVIL, request: { id: "workbench.switchContext", args: {} } }]}
        onRun={vi.fn()}
      />,
    );
    const nav = screen.getByTestId("breadcrumb");
    expect(nav.querySelector("img")).toBeNull();
    expect(screen.getByTestId("breadcrumb-cluster").textContent).toBe(EVIL);
  });
});
