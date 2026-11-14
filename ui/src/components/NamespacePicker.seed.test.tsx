/**
 * CS-06b-2c-3 acceptance tests — NamespacePicker re-validates its seeded
 * `checked` state (cs-06b-2c-2 security review follow-up, gate for CS-20):
 * `selected` is a prop, so it is not trusted to be DNS-1123 / at most 6 / distinct.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import NamespacePicker from "./NamespacePicker";

function open(selected: readonly string[], available: readonly string[] = []) {
  const onApply = vi.fn();
  render(<NamespacePicker available={available} selected={selected} onApply={onApply} />);
  fireEvent.click(screen.getByTestId("ns-picker-trigger"));
  return { onApply };
}
const names = () =>
  screen.queryAllByTestId(/^ns-picker-option-/).map((el) => (el.getAttribute("data-testid") ?? "").replace("ns-picker-option-", ""));

describe("NamespacePicker — seeded state is re-validated", () => {
  it("drops invalid seeded names: no option is rendered and none is ever applied", () => {
    const { onApply } = open(["ok", "Bad_NS", "<b>x</b>", "a‮b", "*"]);
    expect(names()).toEqual(["ok"]);
    fireEvent.click(screen.getByTestId("ns-picker-apply"));
    expect(onApply).toHaveBeenCalledWith(["ok"]);
  });

  it("de-duplicates the seed and keeps at most 6, in order", () => {
    const seed = ["a", "b", "a", "c", "d", "e", "f", "g", "h"];
    const { onApply } = open(seed);
    expect(names()).toEqual(["a", "b", "c", "d", "e", "f"]);
    fireEvent.click(screen.getByTestId("ns-picker-apply"));
    expect(onApply).toHaveBeenCalledWith(["a", "b", "c", "d", "e", "f"]);
  });

  it("a seed with only invalid names behaves as empty: Apply is disabled", () => {
    open(["Bad_NS", "x".repeat(64)]);
    expect(names()).toEqual([]);
    expect(screen.getByTestId("ns-picker-apply").getAttribute("aria-disabled")).toBe("true");
  });
});
