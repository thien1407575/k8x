/**
 * CS-44 (44-1) acceptance — ListFrame slots for the shared header (design.md section 1).
 * Planner-owned, READ-ONLY for implementers. New props go through a `Record<string, unknown>`
 * spread so this file type-checks before the props exist. RED until 44-1.
 */
import { describe, expect, it } from "vitest";
import { render, screen, within } from "@testing-library/react";
import ListFrame from "./ListFrame";

const base = { title: "Deployments", count: "3 items" } as const;
const x = (o: Record<string, unknown>): Record<string, unknown> => o;

describe("ListFrame — testIdPrefix", () => {
  it("prefix `resource` gives the pinned ResourceTable ids", () => {
    render(
      <ListFrame {...base} {...x({ testIdPrefix: "resource" })} state={{ kind: "ready" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.getByTestId("resource-title").textContent).toBe("Deployments");
    expect(screen.getByTestId("resource-count").textContent).toBe("3 items");
  });

  it("prefix `resource`: loading, empty, no-match, error ids", () => {
    const states = [
      [{ kind: "loading" }, "resource-loading"],
      [{ kind: "empty" }, "resource-empty"],
      [{ kind: "filteredEmpty", filter: "x" }, "resource-no-match"],
      [{ kind: "error", message: "boom" }, "resource-error"],
    ] as const;
    for (const [state, id] of states) {
      const { unmount } = render(
        <ListFrame {...base} {...x({ testIdPrefix: "resource" })} state={state}>
          <div />
        </ListFrame>,
      );
      expect(screen.getByTestId(id)).toBeTruthy();
      unmount();
    }
  });

  it("guard: default prefix keeps today's ids", () => {
    render(
      <ListFrame {...base} state={{ kind: "filteredEmpty", filter: "x" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.getByTestId("list-count")).toBeTruthy();
    expect(screen.getByTestId("list-filtered-empty")).toBeTruthy();
  });
});

describe("ListFrame — header slots", () => {
  it("order: title, count, meta, then filter, then controls", () => {
    render(
      <ListFrame
        {...base}
        {...x({
          meta: <span data-testid="m">all namespaces</span>,
          controls: <span data-testid="c">controls</span>,
        })}
        filter={<span data-testid="f">filter</span>}
        state={{ kind: "ready" }}
      >
        <div />
      </ListFrame>,
    );
    const pos = (id: string) => screen.getByTestId(id);
    const before = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    const header = screen.getByRole("heading", { name: "Deployments" }).closest("header") as HTMLElement;
    expect(within(header).getByTestId("m")).toBeTruthy();
    expect(within(header).getByTestId("f")).toBeTruthy();
    expect(within(header).getByTestId("c")).toBeTruthy();
    expect(before(screen.getByTestId("list-count"), pos("m"))).toBe(true);
    expect(before(pos("m"), pos("f"))).toBe(true);
    expect(before(pos("f"), pos("c"))).toBe(true);
  });

  it("errorActions render only for the error state (never forbidden)", () => {
    const actions = x({ errorActions: <button type="button">Retry</button> });
    const { unmount } = render(
      <ListFrame {...base} {...actions} state={{ kind: "error", message: "boom" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    unmount();
    render(
      <ListFrame {...base} {...actions} state={{ kind: "forbidden", what: "Deployments" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
  });

  it("notices render between the header and the body", () => {
    render(
      <ListFrame {...base} {...x({ notices: <p data-testid="n">stale</p> })} state={{ kind: "ready" }}>
        <div data-testid="body" />
      </ListFrame>,
    );
    const n = screen.getByTestId("n");
    expect(Boolean(n.compareDocumentPosition(screen.getByTestId("body")) & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
  });
});

describe("ListFrame — reserved bulk slot (no layout jump)", () => {
  it("not selectable: no slot", () => {
    render(
      <ListFrame {...base} state={{ kind: "ready" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.queryByTestId("bulk-slot")).toBeNull();
  });

  it("selectable, nothing selected: the slot shows the hint and is NOT a bulk-bar", () => {
    render(
      <ListFrame {...base} {...x({ selectable: true })} state={{ kind: "ready" }}>
        <div />
      </ListFrame>,
    );
    const slot = screen.getByTestId("bulk-slot");
    expect(slot.textContent).toContain("Select rows for bulk actions");
    expect(screen.queryByTestId("bulk-bar")).toBeNull();
    expect(slot.className).toContain("min-h-8");
  });

  it("selectable with a bulk bar: same slot element, hint gone, same reserved height class", () => {
    const { rerender } = render(
      <ListFrame {...base} {...x({ selectable: true })} state={{ kind: "ready" }}>
        <div />
      </ListFrame>,
    );
    const idleClass = screen.getByTestId("bulk-slot").className;
    rerender(
      <ListFrame
        {...base}
        {...x({ selectable: true, bulk: <div data-testid="bulk-bar" className="h-8">2 selected</div> })}
        state={{ kind: "ready" }}
      >
        <div />
      </ListFrame>,
    );
    const slot = screen.getByTestId("bulk-slot");
    expect(slot.className).toBe(idleClass);
    expect(within(slot).getByTestId("bulk-bar")).toBeTruthy();
    expect(slot.textContent).not.toContain("Select rows for bulk actions");
  });

  it("the slot stays mounted while loading", () => {
    render(
      <ListFrame {...base} {...x({ selectable: true })} state={{ kind: "loading" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.getByTestId("bulk-slot")).toBeTruthy();
  });
});
