/**
 * CS-52 acceptance (52-1) — Settings nav, search, section headers.
 * Planner-owned, READ-ONLY. openspec/changes/cs-52-settings-ia/design.md §D1-D4.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import SettingsPanel from "./SettingsPanel";
import { defaultSnapshot } from "../../lib/settings/settings";

afterEach(cleanup);

function setup(props: { showWindowsShell?: boolean } = {}) {
  const onClose = vi.fn();
  render(
    <SettingsPanel
      snapshot={defaultSnapshot()}
      onChange={vi.fn()}
      onReset={vi.fn()}
      onClose={onClose}
      showWindowsShell={props.showWindowsShell}
    />,
  );
  const panel = screen.getByTestId("settings-panel");
  const search = within(panel).getByRole("searchbox", { name: "Search settings" }) as HTMLInputElement;
  return { onClose, panel, search };
}

const hiddenIn = (el: HTMLElement) => el.closest("[hidden]") !== null;

describe("SettingsPanel — nav + section headers", () => {
  it("lists the rendered sections in a named nav", () => {
    const { panel } = setup();
    const nav = within(panel).getByRole("navigation", { name: "Settings sections" });
    const names = within(nav).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names).toEqual(["Appearance", "Safety", "Inspector", "Table", "Window"]);
  });

  it("adds Terminal between Table and Window on Windows", () => {
    const { panel } = setup({ showWindowsShell: true });
    const nav = within(panel).getByRole("navigation", { name: "Settings sections" });
    const names = within(nav).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names).toEqual(["Appearance", "Safety", "Inspector", "Table", "Terminal", "Window"]);
  });

  it("every section has a real h3 header inside a labelled section", () => {
    const { panel } = setup();
    for (const name of ["Appearance", "Safety", "Inspector", "Table", "Window"]) {
      const h = within(panel).getByRole("heading", { level: 3, name });
      expect(h.closest("section")?.getAttribute("aria-labelledby")).toBe(h.id);
    }
  });

  it("a nav click scrolls that section into view and marks it current", () => {
    const scroll = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", { configurable: true, value: scroll });
    const { panel } = setup();
    const nav = within(panel).getByRole("navigation", { name: "Settings sections" });
    const btn = within(nav).getByRole("button", { name: "Inspector" });
    fireEvent.click(btn);
    expect(scroll).toHaveBeenCalled();
    expect(scroll.mock.contexts[0]).toBe(within(panel).getByTestId("settings-group-inspector"));
    expect(btn.getAttribute("aria-current")).toBe("true");
  });

  it("keeps the initial focus on the Theme select", () => {
    const { panel } = setup();
    expect(document.activeElement).toBe(within(panel).getByLabelText("Theme"));
  });
});

describe("SettingsPanel — search", () => {
  it("filters rows by label and highlights the match as a text node", () => {
    const { panel, search } = setup();
    fireEvent.change(search, { target: { value: "density" } });
    const density = within(panel).getByLabelText("Table density");
    expect(hiddenIn(density)).toBe(false);
    expect(hiddenIn(within(panel).getByLabelText("Theme"))).toBe(true);
    expect(hiddenIn(within(panel).getByTestId("settings-group-inspector"))).toBe(true);
    const marks = panel.querySelectorAll("mark");
    expect([...marks].map((m) => m.textContent)).toEqual(["density"]);
    // accessible name is unchanged by the highlight
    expect(within(panel).getByLabelText("Table density")).toBe(density);
  });

  it("matches the hint text (force delete → the typed-delete row)", () => {
    const { panel, search } = setup();
    fireEvent.change(search, { target: { value: "force delete" } });
    expect(hiddenIn(within(panel).getByLabelText('Require typing "delete" to confirm deletes'))).toBe(false);
  });

  it("shows a status line when nothing matches", () => {
    const { panel, search } = setup();
    fireEvent.change(search, { target: { value: "zzzz" } });
    expect(within(panel).getByRole("status").textContent).toContain("No settings match “zzzz”.");
  });

  it("treats the query as plain text", () => {
    const { panel, search } = setup();
    for (const q of ["(", "[", "<img src=x onerror=alert(1)>"]) {
      expect(() => fireEvent.change(search, { target: { value: q } }), q).not.toThrow();
    }
    expect(panel.querySelector("img")).toBeNull();
  });

  it("Escape clears a non-empty query first; the next Escape closes", () => {
    const { panel, search, onClose } = setup();
    fireEvent.change(search, { target: { value: "density" } });
    fireEvent.keyDown(search, { key: "Escape" });
    expect(search.value).toBe("");
    expect(onClose).not.toHaveBeenCalled();
    expect(hiddenIn(within(panel).getByLabelText("Theme"))).toBe(false);
    fireEvent.keyDown(search, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("the Tab trap skips hidden rows", () => {
    const { panel, search } = setup();
    fireEvent.change(search, { target: { value: "density" } });
    const density = within(panel).getByLabelText("Table density");
    density.focus();
    fireEvent.keyDown(panel, { key: "Tab" });
    const active = document.activeElement as HTMLElement;
    expect(active.closest("[hidden]")).toBeNull();
  });
});
