/** CS-35 S1 (35-1): ListFrame renders one header + one state set for every list. */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import ListFrame from "./ListFrame";

const base = { title: "Pods", count: "12 items" } as const;

describe("ListFrame", () => {
  it("shows title, count live region and children when ready", () => {
    render(
      <ListFrame {...base} state={{ kind: "ready" }}>
        <div data-testid="body">rows</div>
      </ListFrame>,
    );
    expect(screen.getByRole("heading", { name: "Pods" })).toBeTruthy();
    expect(screen.getByTestId("list-count").getAttribute("aria-live")).toBe("polite");
    expect(screen.getByTestId("list-count").textContent).toBe("12 items");
    expect(screen.getByTestId("body")).toBeTruthy();
  });

  it("loading: busy skeleton, no children", () => {
    render(
      <ListFrame {...base} state={{ kind: "loading" }}>
        <div data-testid="body" />
      </ListFrame>,
    );
    expect(screen.getByTestId("list-loading").getAttribute("aria-busy")).toBe("true");
    expect(screen.queryByTestId("body")).toBeNull();
  });

  it("forbidden: names the kind, hints, and offers NO Retry", () => {
    render(
      <ListFrame {...base} state={{ kind: "forbidden", what: "pods" }}>
        <div />
      </ListFrame>,
    );
    const el = screen.getByTestId("list-forbidden");
    expect(el.getAttribute("role")).toBe("alert");
    expect(el.textContent).toContain("You cannot list pods");
    expect(screen.queryByRole("button", { name: /retry/i })).toBeNull();
  });

  it("filteredEmpty offers Reset filters; error is an alert; empty is a status", () => {
    const onReset = vi.fn();
    const { rerender } = render(
      <ListFrame {...base} state={{ kind: "filteredEmpty", filter: "zzz" }} onResetFilters={onReset}>
        <div />
      </ListFrame>,
    );
    expect(screen.getByTestId("list-filtered-empty").textContent).toContain("zzz");
    fireEvent.click(screen.getByRole("button", { name: "Reset filters" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    rerender(
      <ListFrame {...base} state={{ kind: "error", message: "connection refused" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.getByTestId("list-error").getAttribute("role")).toBe("alert");
    rerender(
      <ListFrame {...base} state={{ kind: "empty" }}>
        <div />
      </ListFrame>,
    );
    expect(screen.getByTestId("list-empty").getAttribute("role")).toBe("status");
  });

  it("namespace chips: remove and Clear call back; none for cluster-scoped (null)", () => {
    const onNamespaces = vi.fn();
    const { rerender } = render(
      <ListFrame {...base} state={{ kind: "ready" }} namespaces={["a", "b"]} onNamespaces={onNamespaces}>
        <div />
      </ListFrame>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove namespace a" }));
    expect(onNamespaces).toHaveBeenLastCalledWith(["b"]);
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onNamespaces).toHaveBeenLastCalledWith([]);
    rerender(
      <ListFrame {...base} state={{ kind: "ready" }} namespaces={null}>
        <div />
      </ListFrame>,
    );
    expect(screen.queryByTestId("list-namespaces")).toBeNull();
  });

  it("renders hostile text as text", () => {
    render(
      <ListFrame title={'<img src=x onerror="alert(1)">'} count="1 item" state={{ kind: "ready" }}>
        <div />
      </ListFrame>,
    );
    expect(document.querySelector("img")).toBeNull();
  });
});
