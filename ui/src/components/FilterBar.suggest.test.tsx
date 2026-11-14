/**
 * CS-06b-2c-3 acceptance tests — FilterBar autocomplete UI
 * (openspec/changes/cs-06b-2c-3-autocomplete-views/design.md §FilterBar).
 * Contract: optional `getSuggestionSources` (lazy, called on input change
 * only); input becomes a combobox with a listbox of `filter-suggestion`
 * options (ids by INDEX); ArrowUp/ArrowDown move, Tab accepts the highlighted
 * option (first one by default), Enter ALWAYS applies the typed text, Esc
 * closes the list first; option text is text only.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import FilterBar from "./FilterBar";
import type { SuggestSources } from "../lib/filter/autocomplete";

const NS = ["checkout", "kube-system", "payments"];
const sources = (namespaces: readonly string[] = NS): SuggestSources => ({ namespaces, labels: null });

// `null` = render WITHOUT the prop (an `undefined` argument would pick up the default — ruling, escalation 2026-11-14).
function setup(getSources: (() => SuggestSources) | null = () => sources()) {
  const onApply = vi.fn();
  const onClear = vi.fn();
  render(
    <FilterBar appliedText="" onApply={onApply} onClear={onClear} getSuggestionSources={getSources ?? undefined} />,
  );
  const input = screen.getByTestId("filter-input") as HTMLInputElement;
  const type = (text: string) => fireEvent.change(input, { target: { value: text } });
  return { onApply, onClear, input, type };
}

const options = () => screen.queryAllByTestId("filter-suggestion");
const optionTexts = () => options().map((o) => o.textContent);
const selectedIndex = () => options().findIndex((o) => o.getAttribute("aria-selected") === "true");

describe("FilterBar — autocomplete", () => {
  it("without `getSuggestionSources` nothing changes: still a plain textbox, no listbox while typing", () => {
    const { input, type } = setup(null);
    type("sta");
    expect(input.getAttribute("role")).toBeNull();
    expect(screen.queryByTestId("filter-suggestions")).toBeNull();
  });

  it("typing opens a listbox; the input is a combobox wired to it with the first option highlighted", () => {
    const { input, type } = setup();
    expect(input.getAttribute("role")).toBe("combobox");
    expect(input.getAttribute("aria-expanded")).toBe("false");
    type("sta");
    const list = screen.getByTestId("filter-suggestions");
    expect(list.getAttribute("role")).toBe("listbox");
    expect(list.getAttribute("aria-label")).toBe("Filter suggestions");
    expect(optionTexts()).toEqual(["status:"]);
    expect(options()[0].getAttribute("role")).toBe("option");
    expect(input.getAttribute("aria-expanded")).toBe("true");
    expect(input.getAttribute("aria-autocomplete")).toBe("list");
    expect(input.getAttribute("aria-controls")).toBe(list.id);
    expect(input.getAttribute("aria-activedescendant")).toBe(options()[0].id);
    expect(options()[0].getAttribute("aria-selected")).toBe("true");
  });

  it("renders suggestions as text only and ids by index, never by value", () => {
    const { type } = setup(() => sources(["<img src=x onerror=alert(1)>", "ok", "a/b.c"]));
    type("-n ");
    expect(optionTexts()).toEqual(["ok"]);
    expect(document.querySelector("img")).toBeNull();
    expect(options()[0].id).toBe("filter-suggestion-0");
  });

  it("ArrowDown / ArrowUp move the highlight, wrap around, and keep aria-activedescendant in sync", () => {
    const { input, type } = setup();
    type("-n ");
    expect(selectedIndex()).toBe(0);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selectedIndex()).toBe(1);
    expect(input.getAttribute("aria-activedescendant")).toBe("filter-suggestion-1");
    fireEvent.keyDown(input, { key: "ArrowUp" });
    fireEvent.keyDown(input, { key: "ArrowUp" });
    expect(selectedIndex()).toBe(2);
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(selectedIndex()).toBe(0);
  });

  it("Tab accepts the highlighted option without applying, and the list closes when nothing is left to complete", () => {
    const { input, type, onApply } = setup();
    type("-n ");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    const notPrevented = fireEvent.keyDown(input, { key: "Tab" });
    expect(notPrevented).toBe(false);
    expect(input.value).toBe("-n kube-system");
    expect(onApply).not.toHaveBeenCalled();
    expect(screen.queryByTestId("filter-suggestions")).toBeNull();
  });

  it("Tab accepts the first option by default and chains: accepting `--namespace=` lists namespaces next", () => {
    const { input, type } = setup();
    type("--na");
    fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("--namespace=");
    expect(optionTexts()).toEqual(NS);
  });

  it("Tab with the list closed is left to the browser (not prevented, text unchanged)", () => {
    const { input, type } = setup();
    type("nginx");
    expect(screen.queryByTestId("filter-suggestions")).toBeNull();
    expect(fireEvent.keyDown(input, { key: "Tab" })).toBe(true);
    expect(input.value).toBe("nginx");
  });

  it("Enter applies the TYPED text through parseFilter (never the highlighted suggestion) and closes the list", () => {
    const { input, type, onApply } = setup();
    type("sta");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onApply).toHaveBeenCalledTimes(1);
    expect(onApply.mock.calls[0][1]).toBe("sta");
    expect(input.value).toBe("sta");
    expect(screen.queryByTestId("filter-suggestions")).toBeNull();
  });

  it("Esc closes only the list (text kept, onClear not called); a second Esc clears as before", () => {
    const { input, type, onClear } = setup();
    type("-n ");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByTestId("filter-suggestions")).toBeNull();
    expect(input.value).toBe("-n ");
    expect(onClear).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Escape" });
    expect(input.value).toBe("");
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("clicking an option accepts it and keeps focus in the input; sources are read on change only; blur closes", () => {
    const getSources = vi.fn(() => sources());
    const { input, type } = setup(getSources);
    expect(getSources).not.toHaveBeenCalled();
    input.focus();
    type("-n pa");
    expect(getSources).toHaveBeenCalledTimes(1);
    const option = options()[0];
    expect(fireEvent.mouseDown(option)).toBe(false); // default prevented → input keeps focus
    fireEvent.click(option);
    expect(input.value).toBe("-n payments");
    expect(document.activeElement).toBe(input);
    type("-n ");
    expect(options().length).toBeGreaterThan(0);
    fireEvent.blur(input);
    expect(screen.queryByTestId("filter-suggestions")).toBeNull();
  });
});
