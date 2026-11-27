/**
 * CS-07-2 acceptance — Settings panel (openspec/changes/cs-07-settings/
 * design.md §4.2). Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import SettingsPanel, { FORCE_DELETE_HINT, SETTINGS_READONLY_TEXT } from "./SettingsPanel";
import { DEFAULT_SETTINGS, defaultSnapshot, type SettingsSnapshot } from "../../lib/settings/settings";

const TYPED = 'Require typing "delete" to confirm deletes';
// CS-26-0b integrity-ack: the wire shape gains 3 booleans (spread so this file type-checks before and after `just gen-types`).
const PIN_DEFAULTS = { workbenchSideBarPinned: true, workbenchPanelPinned: true, workbenchAuxBarPinned: true, terminalWindowsShell: "powershell" as const, inspectorPodLayout: "sections" as const, inspectorRememberCollapsed: true, inspectorWidth: 400, inspectorServiceEndpoints: true, inspectorSectionShortcuts: false, inspectorPodRawJson: false, inspectorKeepDeletedSnapshot: true, tableSortCycle: "threeState" as const, tableConfirmTypeThreshold: 10, tableHiddenRowsOnFilter: "unselect" as const, tableRowMenuHover: "hover" as const };

function setup(snapshot: SettingsSnapshot = defaultSnapshot(), error: string | null = null) {
  const onChange = vi.fn();
  const onReset = vi.fn();
  const onClose = vi.fn();
  render(<SettingsPanel snapshot={snapshot} onChange={onChange} onReset={onReset} onClose={onClose} error={error} />);
  return { onChange, onReset, onClose, panel: screen.getByTestId("settings-panel") };
}

describe("SettingsPanel", () => {
  it("is a labelled modal dialog showing the current values", () => {
    const { panel } = setup({
      ...defaultSnapshot(),
      values: { workbenchTheme: "k8x-light", tableDensity: "comfortable", confirmTypedDelete: true, windowOnClusterSwitch: "newWindow", workbenchGroupColors: {}, ...PIN_DEFAULTS },
    });
    expect(panel.getAttribute("role")).toBe("dialog");
    expect(panel.getAttribute("aria-modal")).toBe("true");
    expect(panel.getAttribute("aria-label")).toBe("Settings");
    const theme = within(panel).getByLabelText("Theme") as HTMLSelectElement;
    expect(theme.value).toBe("k8x-light");
    expect([...theme.options].map((o) => o.value)).toEqual(["auto", "k8x-dark", "k8x-light"]);
    const density = within(panel).getByLabelText("Table density") as HTMLSelectElement;
    expect(density.value).toBe("comfortable");
    expect([...density.options].map((o) => o.value)).toEqual(["compact", "comfortable"]);
    expect((within(panel).getByLabelText(TYPED) as HTMLInputElement).checked).toBe(true);
    expect(panel.textContent).toContain(FORCE_DELETE_HINT);
  });

  it("theme and density changes send one-key patches", () => {
    const { panel, onChange } = setup();
    fireEvent.change(within(panel).getByLabelText("Theme"), { target: { value: "k8x-dark" } });
    fireEvent.change(within(panel).getByLabelText("Table density"), { target: { value: "comfortable" } });
    expect(onChange.mock.calls).toEqual([[{ workbenchTheme: "k8x-dark" }], [{ tableDensity: "comfortable" }]]);
  });

  it("turning typed delete OFF needs an explicit confirm; Keep on sends nothing", () => {
    const { panel, onChange } = setup();
    const box = within(panel).getByLabelText(TYPED) as HTMLInputElement;
    fireEvent.click(box);
    const confirm = within(panel).getByTestId("settings-weaken-confirm");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(within(confirm).getByTestId("settings-weaken-cancel"));
    expect(within(panel).queryByTestId("settings-weaken-confirm")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
    expect((within(panel).getByLabelText(TYPED) as HTMLInputElement).checked).toBe(true);
    fireEvent.click(within(panel).getByLabelText(TYPED));
    fireEvent.click(within(within(panel).getByTestId("settings-weaken-confirm")).getByTestId("settings-weaken-ok"));
    expect(onChange.mock.calls).toEqual([[{ confirmTypedDelete: false }]]);
  });

  it("turning typed delete back ON applies at once", () => {
    const { panel, onChange } = setup({
      ...defaultSnapshot(),
      values: { ...DEFAULT_SETTINGS, confirmTypedDelete: false },
      modified: ["confirm.typedDelete"],
    });
    fireEvent.click(within(panel).getByLabelText(TYPED));
    expect(within(panel).queryByTestId("settings-weaken-confirm")).toBeNull();
    expect(onChange.mock.calls).toEqual([[{ confirmTypedDelete: true }]]);
  });

  it("marks modified keys and resets one key to its default", () => {
    const { panel, onReset } = setup({
      ...defaultSnapshot(),
      values: { ...DEFAULT_SETTINGS, tableDensity: "comfortable" },
      modified: ["table.density"],
    });
    expect(within(panel).getByTestId("setting-modified-table.density").textContent).toBe("Modified");
    expect(within(panel).queryByTestId("setting-modified-workbench.theme")).toBeNull();
    expect(within(panel).queryByRole("button", { name: "Reset Theme to default" })).toBeNull();
    fireEvent.click(within(panel).getByRole("button", { name: "Reset Table density to default" }));
    expect(onReset.mock.calls).toEqual([[["table.density"]]]);
  });

  it("read-only store disables every control and says why; warnings and errors are text", () => {
    const { panel, onChange } = setup(
      {
        ...defaultSnapshot(),
        modified: ["workbench.theme"],
        warnings: [{ kind: "newerVersion", found: 2 }, { kind: "unknownKey", key: "<img src=x onerror=alert(1)>" }],
        writable: false,
      },
      "cannot write `C:/x/settings.json`",
    );
    expect(within(panel).getByTestId("settings-readonly").textContent).toBe(SETTINGS_READONLY_TEXT);
    for (const label of ["Theme", "Table density", TYPED]) {
      expect((within(panel).getByLabelText(label) as HTMLInputElement | HTMLSelectElement).disabled, label).toBe(true);
    }
    expect((within(panel).getByRole("button", { name: "Reset Theme to default" }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    const items = within(within(panel).getByTestId("settings-warnings")).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      "settings.json was written by a newer k8x (version 2) — settings are read-only",
      'Unknown setting "<img src=x onerror=alert(1)>" ignored',
    ]);
    expect(panel.querySelector("img")).toBeNull();
    expect(within(panel).getByTestId("settings-error").textContent).toBe("cannot write `C:/x/settings.json`");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Escape and the close button close the panel", () => {
    const { panel, onClose } = setup();
    fireEvent.keyDown(panel, { key: "Escape" });
    fireEvent.click(within(panel).getByRole("button", { name: "Close settings" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
