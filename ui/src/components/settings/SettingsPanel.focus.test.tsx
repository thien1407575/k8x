/**
 * CS-07-2 implementer tests — SettingsPanel focus + accessibility
 * (approved `ui-ux.md` §5/§6/§8; design-review R2: reuse the CheatSheet Tab
 * trap). Implementer-owned — the frozen acceptance tests live in
 * `SettingsPanel.test.tsx` (planner, READ-ONLY).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import SettingsPanel from "./SettingsPanel";
import { DEFAULT_SETTINGS, defaultSnapshot, type SettingsSnapshot } from "../../lib/settings/settings";

const TYPED = 'Require typing "delete" to confirm deletes';

function setup(snapshot: SettingsSnapshot = defaultSnapshot()) {
  const onChange = vi.fn();
  const onReset = vi.fn();
  const onClose = vi.fn();
  render(<SettingsPanel snapshot={snapshot} onChange={onChange} onReset={onReset} onClose={onClose} />);
  return { onChange, onReset, onClose, panel: screen.getByTestId("settings-panel") };
}

describe("SettingsPanel — focus + a11y (implementer)", () => {
  it("initial focus is the first enabled control (Theme select)", () => {
    const { panel } = setup();
    expect(document.activeElement).toBe(within(panel).getByLabelText("Theme"));
  });

  it("read-only: initial focus is the Close settings button", () => {
    const { panel } = setup({ ...defaultSnapshot(), writable: false });
    expect(document.activeElement).toBe(within(panel).getByRole("button", { name: "Close settings" }));
  });

  it("Tab order follows DOM order: Close → first nav button; Theme → Table density → first Tab colors input", () => {
    const { panel } = setup();
    const close = within(panel).getByRole("button", { name: "Close settings" });
    close.focus();
    fireEvent.keyDown(panel, { key: "Tab" });
    const nav = within(panel).getByRole("navigation", { name: "Settings sections" });
    expect(document.activeElement).toBe(within(nav).getAllByRole("button")[0]);
    within(panel).getByLabelText("Theme").focus();
    fireEvent.keyDown(panel, { key: "Tab" });
    expect(document.activeElement).toBe(within(panel).getByLabelText("Table density"));
    fireEvent.keyDown(panel, { key: "Tab" });
    const firstColor = panel.querySelector('[data-testid^="group-color-row-"] input[type="color"]');
    expect(firstColor).not.toBeNull();
    expect(document.activeElement).toBe(firstColor);
  });

  it("Tab wraps inside the dialog (focus trap, disabled controls skipped)", () => {
    const { panel } = setup({
      ...defaultSnapshot(),
      values: { ...DEFAULT_SETTINGS, tableDensity: "comfortable" },
      modified: ["table.density"],
      writable: false,
    });
    // Read-only: only the search box, Close and the section nav buttons are focusable.
    const search = within(panel).getByRole("searchbox", { name: "Search settings" });
    const nav = within(panel).getByRole("navigation", { name: "Settings sections" });
    const navButtons = within(nav).getAllByRole("button");
    const last = navButtons[navButtons.length - 1];
    last.focus();
    fireEvent.keyDown(panel, { key: "Tab" });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(panel, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("Tab wraps from the last control back to the search box (header order: title · search · Close)", () => {
    const { panel } = setup();
    // evolved by cs-23 (23-4f): the last control is the cluster-switch select; cs-52: search is the first stop.
    const box = within(panel).getByLabelText("On cluster switch");
    box.focus();
    fireEvent.keyDown(panel, { key: "Tab" });
    expect(document.activeElement).toBe(within(panel).getByRole("searchbox", { name: "Search settings" }));
    fireEvent.keyDown(panel, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(box);
  });

  it("weaken confirm: focus moves to Keep on, and back to the checkbox on Keep on", () => {
    const { panel } = setup();
    const box = within(panel).getByLabelText(TYPED);
    fireEvent.click(box);
    const confirm = within(panel).getByTestId("settings-weaken-confirm");
    expect(document.activeElement).toBe(within(confirm).getByTestId("settings-weaken-cancel"));
    fireEvent.click(within(confirm).getByTestId("settings-weaken-cancel"));
    expect(document.activeElement).toBe(box);
  });

  it("weaken confirm: focus returns to the checkbox after Turn off", () => {
    const { panel, onChange } = setup();
    const box = within(panel).getByLabelText(TYPED);
    fireEvent.click(box);
    fireEvent.click(within(within(panel).getByTestId("settings-weaken-confirm")).getByTestId("settings-weaken-ok"));
    expect(onChange.mock.calls).toEqual([[{ confirmTypedDelete: false }]]);
    expect(document.activeElement).toBe(box);
  });

  it("Escape with the confirm open acts as Keep on first, then closes the panel", () => {
    const { panel, onClose } = setup();
    const box = within(panel).getByLabelText(TYPED);
    fireEvent.click(box);
    expect(within(panel).getByTestId("settings-weaken-confirm")).toBeTruthy();
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(within(panel).queryByTestId("settings-weaken-confirm")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(box);
    fireEvent.keyDown(panel, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("disabled controls reference the read-only note via aria-describedby", () => {
    const { panel } = setup({
      ...defaultSnapshot(),
      modified: ["workbench.theme"],
      writable: false,
    });
    const noteId = within(panel).getByTestId("settings-readonly").getAttribute("id");
    expect(noteId).toBeTruthy();
    for (const label of ["Theme", "Table density", TYPED]) {
      const describedBy = within(panel).getByLabelText(label).getAttribute("aria-describedby") ?? "";
      expect(describedBy.split(" "), label).toContain(noteId);
    }
    const reset = within(panel).getByRole("button", { name: "Reset Theme to default" });
    expect((reset.getAttribute("aria-describedby") ?? "").split(" ")).toContain(noteId);
  });

  it("no warnings list and no read-only note when the store is clean", () => {
    const { panel } = setup();
    expect(within(panel).queryByTestId("settings-warnings")).toBeNull();
    expect(within(panel).queryByTestId("settings-readonly")).toBeNull();
    expect(within(panel).queryByTestId("settings-error")).toBeNull();
  });

  it("a broadcast that turns typed delete off dismisses a pending confirm", () => {
    const onChange = vi.fn();
    const onReset = vi.fn();
    const onClose = vi.fn();
    const { rerender } = render(
      <SettingsPanel snapshot={defaultSnapshot()} onChange={onChange} onReset={onReset} onClose={onClose} />,
    );
    const panel = screen.getByTestId("settings-panel");
    fireEvent.click(within(panel).getByLabelText(TYPED));
    expect(within(panel).getByTestId("settings-weaken-confirm")).toBeTruthy();
    // Another window turned typed delete off — the confirm is moot (ui-ux Q-U3).
    rerender(
      <SettingsPanel
        snapshot={{
          ...defaultSnapshot(),
          values: { ...DEFAULT_SETTINGS, confirmTypedDelete: false },
          modified: ["confirm.typedDelete"],
        }}
        onChange={onChange}
        onReset={onReset}
        onClose={onClose}
      />,
    );
    expect(within(panel).queryByTestId("settings-weaken-confirm")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });
});
