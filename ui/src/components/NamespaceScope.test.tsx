/**
 * CS-43 slice 43-2 — NamespaceScope component (design.md §4). Pure component:
 * names + state come in as props, the choice goes out through `onChoose`.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import NamespaceScope, { type NamespaceScopeProps } from "./NamespaceScope";

const ENABLED = { enabled: true, label: "checkout", targetId: "t1" } as const;

function setup(over: Partial<NamespaceScopeProps> = {}) {
  const onChoose = vi.fn();
  const utils = render(
    <NamespaceScope
      state={ENABLED}
      names={["checkout", "payments", "Web-API"]}
      namesStatus="ok"
      onChoose={onChoose}
      {...over}
    />,
  );
  return { onChoose, ...utils };
}

const trigger = () => screen.getByTestId("ns-scope-trigger") as HTMLButtonElement;
const open = () => fireEvent.click(trigger());
const filter = () => screen.getByTestId("ns-scope-filter") as HTMLInputElement;

describe("NamespaceScope", () => {
  it("(a) lists all names with an empty filter, All namespaces first", () => {
    setup();
    open();
    const options = screen.getAllByRole("option").map((o) => o.getAttribute("data-testid"));
    expect(options).toEqual([
      "ns-scope-option-all",
      "ns-scope-option-checkout",
      "ns-scope-option-payments",
      "ns-scope-option-Web-API",
    ]);
    expect(trigger().textContent).toBe("Namespace · checkout");
    expect(trigger().getAttribute("aria-haspopup")).toBe("listbox");
    expect(document.activeElement).toBe(filter());
  });

  it("(b) typing filters case-insensitively", () => {
    setup();
    open();
    fireEvent.change(filter(), { target: { value: "WEB" } });
    expect(screen.queryByTestId("ns-scope-option-checkout")).toBeNull();
    expect(screen.getByTestId("ns-scope-option-Web-API")).toBeTruthy();
  });

  it("(c) choosing calls onChoose once with the name or * and closes", () => {
    const { onChoose } = setup();
    open();
    fireEvent.click(screen.getByTestId("ns-scope-option-payments"));
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("payments");
    expect(screen.queryByTestId("ns-scope-panel")).toBeNull();
    open();
    fireEvent.click(screen.getByTestId("ns-scope-option-all"));
    expect(onChoose).toHaveBeenCalledTimes(2);
    expect(onChoose).toHaveBeenLastCalledWith("*");
  });

  it("(c) keyboard: ArrowDown + Enter chooses the next option", () => {
    const { onChoose } = setup({ state: { enabled: true, label: "All namespaces", targetId: "t1" } });
    open();
    fireEvent.keyDown(filter(), { key: "ArrowDown" });
    fireEvent.keyDown(filter(), { key: "Enter" });
    expect(onChoose).toHaveBeenCalledTimes(1);
    expect(onChoose).toHaveBeenCalledWith("checkout");
  });

  it("(d) the current choice has aria-selected", () => {
    setup();
    open();
    expect(screen.getByTestId("ns-scope-option-checkout").getAttribute("aria-selected")).toBe("true");
    expect(screen.getByTestId("ns-scope-option-payments").getAttribute("aria-selected")).toBe("false");
    expect(screen.getByTestId("ns-scope-option-all").getAttribute("aria-selected")).toBe("false");
  });

  it("(d) All namespaces is selected when the label is All namespaces", () => {
    setup({ state: { enabled: true, label: "All namespaces", targetId: "t1" } });
    open();
    expect(screen.getByTestId("ns-scope-option-all").getAttribute("aria-selected")).toBe("true");
  });

  it("(e) disabled: aria-disabled, reason as text and title, panel never opens", () => {
    const reason = "Nodes are cluster-scoped, so the namespace scope does not apply.";
    setup({ state: { enabled: false, label: "n/a · cluster-scoped", reason } });
    expect(trigger().getAttribute("aria-disabled")).toBe("true");
    expect(trigger().getAttribute("title")).toBe(reason);
    expect(screen.getByTestId("ns-scope-reason").textContent).toBe(reason);
    open();
    expect(screen.queryByTestId("ns-scope-panel")).toBeNull();
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
  });

  it("(f) loading, error and truncated rows", () => {
    const { rerender, onChoose } = setup({ namesStatus: "loading" });
    open();
    expect(screen.getByTestId("ns-scope-option-payments")).toBeTruthy();
    expect(screen.getByTestId("ns-scope-status").textContent).toBe("Loading namespaces…");
    rerender(
      <NamespaceScope state={ENABLED} names={[]} namesStatus="error" errorReason="forbidden" onChoose={onChoose} />,
    );
    expect(screen.getByTestId("ns-scope-status").textContent).toContain("Can't list namespaces — forbidden");
    rerender(<NamespaceScope state={ENABLED} names={["a"]} namesStatus="truncated" onChoose={onChoose} />);
    expect(screen.getByTestId("ns-scope-status").textContent).toBe(
      "List truncated — type a name to use any namespace",
    );
  });

  it("(g) a typed valid unknown name offers Use namespace <name>; an invalid one offers nothing", () => {
    const { onChoose } = setup();
    open();
    fireEvent.change(filter(), { target: { value: "new-ns" } });
    const use = screen.getByTestId("ns-scope-use");
    expect(use.textContent).toContain("Use namespace new-ns");
    fireEvent.click(use);
    expect(onChoose).toHaveBeenCalledWith("new-ns");
    open();
    fireEvent.change(filter(), { target: { value: "Bad_Name!" } });
    expect(screen.queryByTestId("ns-scope-use")).toBeNull();
  });

  it("(h) Esc closes and refocuses the trigger", () => {
    setup();
    open();
    expect(screen.getByTestId("ns-scope-panel")).toBeTruthy();
    fireEvent.keyDown(filter(), { key: "Escape" });
    expect(screen.queryByTestId("ns-scope-panel")).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });
});
