/**
 * CS-H10 acceptance — "Terminal shell" row (openspec/changes/
 * cs-h10-windows-shell design D4). Planner-owned — READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import SettingsPanel, { WINDOWS_SHELL_HINT } from "./SettingsPanel";
import { defaultSnapshot, type SettingsSnapshot } from "../../lib/settings/settings";

const LABEL = "Terminal shell";

function setup(snapshot: SettingsSnapshot = defaultSnapshot(), showWindowsShell?: boolean) {
  const onChange = vi.fn();
  const onReset = vi.fn();
  render(
    <SettingsPanel
      snapshot={snapshot}
      onChange={onChange}
      onReset={onReset}
      onClose={vi.fn()}
      error={null}
      showWindowsShell={showWindowsShell}
    />,
  );
  return { onChange, onReset, panel: screen.getByTestId("settings-panel") };
}

describe("SettingsPanel — Terminal shell (CS-H10)", () => {
  it("is hidden unless showWindowsShell is set", () => {
    const { panel } = setup();
    expect(within(panel).queryByLabelText(LABEL)).toBeNull();
    expect(panel.textContent).not.toContain(WINDOWS_SHELL_HINT);
  });

  it("offers exactly PowerShell, cmd and Git Bash with PowerShell selected by default", () => {
    const { panel } = setup(defaultSnapshot(), true);
    const select = within(panel).getByLabelText(LABEL) as HTMLSelectElement;
    expect(select.value).toBe("powershell");
    expect([...select.options].map((o) => o.value)).toEqual(["powershell", "cmd", "gitBash"]);
    expect([...select.options].map((o) => o.textContent)).toEqual(["PowerShell", "Command Prompt (cmd)", "Git Bash"]);
  });

  it("links the static hint and sends a one-key patch", () => {
    const { panel, onChange } = setup(defaultSnapshot(), true);
    const select = within(panel).getByLabelText(LABEL) as HTMLSelectElement;
    const hint = within(panel).getByText(WINDOWS_SHELL_HINT);
    expect(hint.id).not.toBe("");
    expect(select.getAttribute("aria-describedby")?.split(" ")).toContain(hint.id);
    fireEvent.change(select, { target: { value: "gitBash" } });
    expect(onChange.mock.calls).toEqual([[{ terminalWindowsShell: "gitBash" }]]);
  });

  it("shows the saved value and resets only its own key", () => {
    const base = defaultSnapshot();
    const snap: SettingsSnapshot = {
      ...base,
      values: { ...base.values, terminalWindowsShell: "cmd" },
      modified: ["terminal.windowsShell"],
    };
    const { panel, onReset } = setup(snap, true);
    expect((within(panel).getByLabelText(LABEL) as HTMLSelectElement).value).toBe("cmd");
    fireEvent.click(within(panel).getByRole("button", { name: `Reset ${LABEL} to default` }));
    expect(onReset.mock.calls).toEqual([[["terminal.windowsShell"]]]);
  });

  it("is disabled when settings are read-only", () => {
    const { panel } = setup({ ...defaultSnapshot(), writable: false }, true);
    expect((within(panel).getByLabelText(LABEL) as HTMLSelectElement).disabled).toBe(true);
  });

  it("keeps On cluster switch as the last select", () => {
    const { panel } = setup(defaultSnapshot(), true);
    const selects = [...panel.querySelectorAll("select")];
    expect(selects.indexOf(within(panel).getByLabelText(LABEL) as HTMLSelectElement)).toBe(selects.length - 2);
    expect(selects[selects.length - 1]).toBe(within(panel).getByLabelText("On cluster switch"));
  });
});
