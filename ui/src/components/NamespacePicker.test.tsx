/**
 * CS-06b-2c-2 acceptance tests — titlebar namespace multi-select picker
 * (UXR-12 GUI half, UXR-3 manual entry; openspec/changes/
 * cs-06b-2c-2-autocomplete-views/design.md §Namespace picker — frozen DOM and
 * test ids). Pure component: the names come in as a prop (cache-only), the
 * result goes out through `onApply`.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import NamespacePicker, { type NamespacePickerProps } from "./NamespacePicker";
import {
  MAX_NAMESPACE_SOURCES,
  NAMESPACE_EMPTY_MESSAGE,
  NAMESPACE_INVALID_MESSAGE,
  NAMESPACE_LIMIT_MESSAGE,
} from "../lib/namespaces";

function setup(over: Partial<NamespacePickerProps> = {}) {
  const onApply = vi.fn();
  const utils = render(<NamespacePicker available={["checkout", "payments", "web"]} selected={[]} onApply={onApply} {...over} />);
  return { onApply, ...utils };
}

const trigger = () => screen.getByTestId("ns-picker-trigger") as HTMLButtonElement;
const open = () => fireEvent.click(trigger());
const option = (ns: string) => screen.getByTestId(`ns-picker-option-${ns}`) as HTMLInputElement;
const manual = () => screen.getByTestId("ns-picker-manual") as HTMLInputElement;
const addManual = (text: string) => {
  fireEvent.change(manual(), { target: { value: text } });
  fireEvent.click(screen.getByTestId("ns-picker-add"));
};

describe("NamespacePicker — trigger and panel", () => {
  it("is a single collapsed trigger by default; opening shows the panel and moves focus into it", () => {
    setup();
    expect(trigger().textContent).toBe("Namespaces");
    expect(trigger().getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByTestId("ns-picker-panel")).toBeNull();
    open();
    const panel = screen.getByTestId("ns-picker-panel");
    expect(trigger().getAttribute("aria-expanded")).toBe("true");
    expect(panel.contains(document.activeElement)).toBe(true);
    for (const ns of ["checkout", "payments", "web"]) expect(option(ns).type).toBe("checkbox");
  });

  it("the `selected` prop shows as a count on the trigger and as checked options (even if not in `available`)", () => {
    setup({ selected: ["web", "audit"] });
    expect(trigger().textContent).toBe("Namespaces (2)");
    open();
    expect(option("web").checked).toBe(true);
    expect(option("audit").checked).toBe(true);
    expect(option("checkout").checked).toBe(false);
  });

  it("renders names as text only and at most 200 rows", () => {
    setup({ available: ['<img src=x onerror="alert(1)">', ...Array.from({ length: 250 }, (_, i) => `ns-${String(i).padStart(3, "0")}`)] });
    open();
    const panel = screen.getByTestId("ns-picker-panel");
    expect(panel.querySelector("img")).toBeNull();
    expect(screen.getAllByTestId(/^ns-picker-option-/)).toHaveLength(MAX_NAMESPACE_SOURCES);
  });

  it("a disabled picker shows its reason as text, never opens", () => {
    setup({ disabledReason: "Open a Pods tab to filter by namespace" });
    expect(trigger().disabled).toBe(true);
    expect(screen.getByTestId("ns-picker-reason").textContent).toBe("Open a Pods tab to filter by namespace");
    fireEvent.click(trigger());
    expect(screen.queryByTestId("ns-picker-panel")).toBeNull();
  });
});

describe("NamespacePicker — selection", () => {
  it("checking and unchecking toggles; at 6 the unchecked options are disabled with a visible limit note", () => {
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    setup({ available: names });
    open();
    for (const ns of names.slice(0, 6)) fireEvent.click(option(ns));
    expect(option("g").disabled).toBe(true);
    expect(option("a").disabled).toBe(false);
    expect(screen.getByTestId("ns-picker-limit").textContent).toContain("6");
    fireEvent.click(option("a"));
    expect(option("a").checked).toBe(false);
    expect(option("g").disabled).toBe(false);
    expect(screen.queryByTestId("ns-picker-limit")).toBeNull();
  });

  it("Apply is disabled with no selection and calls onApply with the names in checking order, then closes and refocuses the trigger", () => {
    const { onApply } = setup();
    open();
    const apply = screen.getByTestId("ns-picker-apply") as HTMLButtonElement;
    expect(apply.disabled).toBe(true);
    fireEvent.click(option("web"));
    fireEvent.click(option("checkout"));
    expect(apply.disabled).toBe(false);
    fireEvent.click(apply);
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply).toHaveBeenCalledWith(["web", "checkout"]);
    expect(screen.queryByTestId("ns-picker-panel")).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it("Esc closes without applying, refocuses the trigger, and the next open starts from `selected` again", () => {
    const { onApply } = setup({ selected: ["web"] });
    open();
    fireEvent.click(option("payments"));
    fireEvent.keyDown(screen.getByTestId("ns-picker-panel"), { key: "Escape" });
    expect(screen.queryByTestId("ns-picker-panel")).toBeNull();
    expect(document.activeElement).toBe(trigger());
    expect(onApply).not.toHaveBeenCalled();
    open();
    expect(option("payments").checked).toBe(false);
    expect(option("web").checked).toBe(true);
  });
});

describe("NamespacePicker — manual entry (UXR-3)", () => {
  it("a valid DNS-1123 name not in the list is added as a checked option and the input clears; Enter works too", () => {
    setup();
    open();
    addManual("audit");
    expect(option("audit").checked).toBe(true);
    expect(manual().value).toBe("");
    fireEvent.change(manual(), { target: { value: "billing" } });
    fireEvent.keyDown(manual(), { key: "Enter" });
    expect(option("billing").checked).toBe(true);
    expect(screen.queryByTestId("ns-picker-error")).toBeNull();
  });

  it("an invalid or blank name shows a fixed alert, is not added, and is never echoed", () => {
    setup();
    open();
    addManual("Bad_NS<script>");
    const error = screen.getByTestId("ns-picker-error");
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.textContent).toBe(NAMESPACE_INVALID_MESSAGE);
    expect(manual().getAttribute("aria-invalid")).toBe("true");
    expect(screen.queryByTestId("ns-picker-option-Bad_NS<script>")).toBeNull();
    addManual("   ");
    expect(screen.getByTestId("ns-picker-error").textContent).toBe(NAMESPACE_EMPTY_MESSAGE);
  });

  it("adding a 7th name explains the limit and adds nothing", () => {
    setup({ available: ["a", "b", "c", "d", "e", "f"] });
    open();
    for (const ns of ["a", "b", "c", "d", "e", "f"]) fireEvent.click(option(ns));
    addManual("extra");
    expect(screen.getByTestId("ns-picker-error").textContent).toBe(NAMESPACE_LIMIT_MESSAGE);
    expect(screen.queryByTestId("ns-picker-option-extra")).toBeNull();
  });
});
