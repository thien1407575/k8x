/** CS-35 35-7b acceptance: the "Table" group of the Settings panel (4 controls, guard tests). */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import SettingsPanel from "./SettingsPanel";
import { defaultSnapshot, type SettingsSnapshot } from "../../lib/settings/settings";

function setup(snapshot: SettingsSnapshot = defaultSnapshot()) {
  const onChange = vi.fn();
  const onReset = vi.fn();
  render(<SettingsPanel snapshot={snapshot} onChange={onChange} onReset={onReset} onClose={() => undefined} />);
  return { onChange, onReset, panel: screen.getByTestId("settings-panel") };
}

const SORT = "Column sort cycle";
const THRESHOLD = "Type count to confirm bulk delete above";
const HIDDEN = "Selected rows hidden by a filter";
const MENU = "Row action menu";
const OFF = "Never ask to type the count";

describe("SettingsPanel table group", () => {
  it("shows the 4 table controls with current values", () => {
    const { panel } = setup();
    const group = within(panel).getByTestId("settings-group-table");
    expect((within(group).getByLabelText(SORT) as HTMLSelectElement).value).toBe("threeState");
    expect((within(group).getByLabelText(THRESHOLD) as HTMLInputElement).value).toBe("10");
    expect((within(group).getByLabelText(HIDDEN) as HTMLSelectElement).value).toBe("unselect");
    expect((within(group).getByLabelText(MENU) as HTMLSelectElement).value).toBe("hover");
  });

  it("enum selects send one-key patches", () => {
    const { panel, onChange } = setup();
    fireEvent.change(within(panel).getByLabelText(SORT), { target: { value: "twoState" } });
    fireEvent.change(within(panel).getByLabelText(HIDDEN), { target: { value: "keep" } });
    fireEvent.change(within(panel).getByLabelText(MENU), { target: { value: "always" } });
    expect(onChange.mock.calls).toEqual([
      [{ tableSortCycle: "twoState" }],
      [{ tableHiddenRowsOnFilter: "keep" }],
      [{ tableRowMenuHover: "always" }],
    ]);
  });

  it("threshold commits a valid number on blur as a one-key patch", () => {
    const { panel, onChange } = setup();
    const input = within(panel).getByLabelText(THRESHOLD);
    fireEvent.change(input, { target: { value: "20" } });
    fireEvent.blur(input);
    expect(onChange.mock.calls).toEqual([[{ tableConfirmTypeThreshold: 20 }]]);
  });

  it("threshold rejects invalid / out-of-range input: no patch, error shown, value reverts", () => {
    const { panel, onChange } = setup();
    const input = within(panel).getByLabelText(THRESHOLD) as HTMLInputElement;
    for (const bad of ["4", "51", "-5", "10.5", "abc", ""]) {
      fireEvent.change(input, { target: { value: bad } });
      fireEvent.blur(input);
      expect(onChange, bad).not.toHaveBeenCalled();
    }
    fireEvent.change(input, { target: { value: "99" } });
    expect(within(panel).getByTestId("setting-error-table.confirmTypeThreshold").textContent).toMatch(/5.*50/);
    fireEvent.blur(input);
    expect(input.value).toBe("10");
    expect(within(panel).queryByTestId("setting-error-table.confirmTypeThreshold")).toBeNull();
  });

  it("the Off switch sends 0", () => {
    const { panel, onChange } = setup();
    fireEvent.click(within(panel).getByLabelText(OFF));
    expect(onChange.mock.calls).toEqual([[{ tableConfirmTypeThreshold: 0 }]]);
  });

  it("threshold 0 shows Off checked and a disabled number field; unchecking restores the default 10", () => {
    const snap = defaultSnapshot();
    snap.values.tableConfirmTypeThreshold = 0;
    const { panel, onChange } = setup(snap);
    expect((within(panel).getByLabelText(OFF) as HTMLInputElement).checked).toBe(true);
    expect((within(panel).getByLabelText(THRESHOLD) as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(within(panel).getByLabelText(OFF));
    expect(onChange.mock.calls).toEqual([[{ tableConfirmTypeThreshold: 10 }]]);
  });

  it("read-only store disables every table control", () => {
    const snap = defaultSnapshot();
    snap.writable = false;
    snap.modified = ["table.sortCycle"];
    const { panel, onChange } = setup(snap);
    for (const label of [SORT, THRESHOLD, HIDDEN, MENU, OFF]) {
      expect((within(panel).getByLabelText(label) as HTMLInputElement).disabled, label).toBe(true);
    }
    expect((within(panel).getByLabelText(`Reset ${SORT} to default`) as HTMLButtonElement).disabled).toBe(true);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("Reset sends the key", () => {
    const snap = defaultSnapshot();
    snap.modified = ["table.confirmTypeThreshold"];
    const { panel, onReset } = setup(snap);
    fireEvent.click(within(panel).getByLabelText(`Reset ${THRESHOLD} to default`));
    expect(onReset.mock.calls).toEqual([[["table.confirmTypeThreshold"]]]);
  });
});
