/**
 * cs-ui-q4 q4-3 [red] — defects 1 and 2 on the namespace scope control.
 * - The disabled reason stays in the DOM (NamespaceScope.test.tsx pins its text and testid) but is no longer a
 *   visible sentence in the title bar: it is `sr-only`; the `title` tooltip keeps it for pointer users.
 * - The trigger never wraps (`whitespace-nowrap`) and never shrinks (`shrink-0`).
 * - The popover is anchored to the RIGHT edge of its trigger (the control sits in the right-aligned cell), is
 *   viewport-bounded, and is not hidden with overflow tricks.
 * jsdom applies no stylesheet, so the contract is the class tokens. Planner-owned, READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import NamespaceScope from "./NamespaceScope";

afterEach(cleanup);

const REASON = "Nodes are cluster-scoped, so the namespace scope does not apply.";
const classes = (el: HTMLElement) => el.className.split(/\s+/);

function mount(state: Parameters<typeof NamespaceScope>[0]["state"]) {
  return render(
    <NamespaceScope state={state} names={["checkout", "kube-system"]} namesStatus="ok" onChoose={vi.fn()} />,
  );
}

describe("NamespaceScope — one-line trigger, no sentence in the bar (defect 1)", () => {
  it("disabled: the reason is sr-only (still in the DOM and in the title), not a visible sentence", () => {
    mount({ enabled: false, label: "n/a · cluster-scoped", reason: REASON });
    const reason = screen.getByTestId("ns-scope-reason");
    expect(reason.textContent).toBe(REASON);
    expect(classes(reason)).toContain("sr-only");
    expect(screen.getByTestId("ns-scope-trigger").getAttribute("title")).toBe(REASON);
  });

  it("the trigger never wraps or shrinks, enabled or disabled", () => {
    const { unmount } = mount({ enabled: true, label: "All namespaces", targetId: "t1" });
    for (const token of ["whitespace-nowrap", "shrink-0"]) {
      expect(classes(screen.getByTestId("ns-scope-trigger")), token).toContain(token);
    }
    unmount();
    mount({ enabled: false, label: "n/a · cluster-scoped", reason: REASON });
    for (const token of ["whitespace-nowrap", "shrink-0"]) {
      expect(classes(screen.getByTestId("ns-scope-trigger")), token).toContain(token);
    }
  });

  it("the wrapper does not shrink either", () => {
    mount({ enabled: true, label: "checkout", targetId: "t1" });
    const wrapper = screen.getByTestId("ns-scope-trigger").parentElement as HTMLElement;
    expect(classes(wrapper)).toContain("shrink-0");
  });
});

describe("NamespaceScope — popover stays inside the window (defect 2)", () => {
  it("is anchored to the right edge of the trigger and bounded by the viewport", () => {
    mount({ enabled: true, label: "checkout", targetId: "t1" });
    fireEvent.click(screen.getByTestId("ns-scope-trigger"));
    const panel = screen.getByTestId("ns-scope-panel");
    const tokens = classes(panel);
    expect(tokens).toContain("right-0");
    expect(tokens).not.toContain("left-0");
    expect(tokens.some((t) => /^max-w-\[.*vw.*\]$/.test(t)), "a viewport-bounded max width").toBe(true);
  });

  it("guard: still an absolutely positioned inline popover with the same test ids", () => {
    mount({ enabled: true, label: "checkout", targetId: "t1" });
    fireEvent.click(screen.getByTestId("ns-scope-trigger"));
    const panel = screen.getByTestId("ns-scope-panel");
    expect(classes(panel)).toContain("absolute");
    expect(screen.getByTestId("ns-scope-filter")).toBeTruthy();
    expect(screen.getByTestId("ns-scope-option-all")).toBeTruthy();
  });
});
