/**
 * cs-ui-q4 q4-3 [red] — defect 1: a truncated breadcrumb crumb must expose its full text on hover.
 * Every crumb button carries `title` = its text (the text stays the only text child; aria-label unchanged).
 * Planner-owned, READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import Breadcrumb from "./Breadcrumb";
import type { Crumb } from "../../lib/commands/breadcrumb";

afterEach(cleanup);

const request = { id: "workbench.showPalette", args: { text: "" } } as Crumb["request"];
const LONG = "payments-reconciliation-batch-worker-7c9d8f";
const crumbs: Crumb[] = [
  { level: "namespace", text: "checkout", request },
  { level: "kind", text: "deployments", request },
  { level: "name", text: LONG, request },
];

describe("Breadcrumb — title on every crumb (defect 1)", () => {
  it("each crumb button has title equal to its full text", () => {
    render(<Breadcrumb crumbs={crumbs} onRun={vi.fn()} />);
    for (const crumb of crumbs) {
      const button = screen.getByTestId(`breadcrumb-${crumb.level}`);
      expect(button.getAttribute("title"), crumb.level).toBe(crumb.text);
    }
  });

  it("guard: aria-label and visible text are unchanged", () => {
    render(<Breadcrumb crumbs={crumbs} onRun={vi.fn()} />);
    const name = screen.getByTestId("breadcrumb-name");
    expect(name.getAttribute("aria-label")).toBe(`Change name: ${LONG}`);
    expect(name.textContent).toBe(LONG);
  });
});
