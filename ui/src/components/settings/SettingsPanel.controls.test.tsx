/**
 * CS-52 acceptance (52-2) — consistent rows, switches, no swatch dot.
 * Planner-owned, READ-ONLY. openspec/changes/cs-52-settings-ia/design.md §D5.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import SettingsPanel, { FORCE_DELETE_HINT } from "./SettingsPanel";
import { SETTING_KEYS, defaultSnapshot } from "../../lib/settings/settings";

afterEach(cleanup);

function setup() {
  render(
    <SettingsPanel
      snapshot={defaultSnapshot()}
      onChange={vi.fn()}
      onReset={vi.fn()}
      onClose={vi.fn()}
      showWindowsShell
    />,
  );
  return screen.getByTestId("settings-panel");
}

/** Keys rendered through `SettingRow` (pins have no row; Tab colors uses its own rows). */
const ROW_KEYS = SETTING_KEYS.filter(
  (k) => !k.endsWith(".pinned") && k !== "workbench.groupColors",
);

const SWITCH_KEYS = [
  "confirm.typedDelete",
  "inspector.rememberCollapsed",
  "inspector.serviceEndpoints",
  "inspector.sectionShortcuts",
  "inspector.podRawJson",
  "inspector.keepDeletedSnapshot",
] as const;

describe("SettingsPanel — rows", () => {
  it("every row has a setting-row test id", () => {
    const panel = setup();
    for (const key of ROW_KEYS) expect(within(panel).getByTestId(`setting-row-${key}`), key).toBeTruthy();
  });

  it("the typed-delete hint lives inside its row and still describes the checkbox", () => {
    const panel = setup();
    const row = within(panel).getByTestId("setting-row-confirm.typedDelete");
    expect(within(row).getByText(FORCE_DELETE_HINT)).toBeTruthy();
    const box = within(row).getByRole("checkbox");
    const ids = (box.getAttribute("aria-describedby") ?? "").split(" ");
    const described = ids.map((id) => document.getElementById(id)?.textContent);
    expect(described).toContain(FORCE_DELETE_HINT);
  });

  it("the hint is a paragraph, not a second label (label count per row stays 1)", () => {
    const panel = setup();
    const row = within(panel).getByTestId("setting-row-confirm.typedDelete");
    expect(row.querySelectorAll(":scope > label, :scope label").length).toBe(1);
  });
});

describe("SettingsPanel — switches", () => {
  it("boolean rows are native checkboxes styled as switches", () => {
    const panel = setup();
    for (const key of SWITCH_KEYS) {
      const box = within(within(panel).getByTestId(`setting-row-${key}`)).getByRole("checkbox") as HTMLInputElement;
      expect(box.type, key).toBe("checkbox");
      expect(box.getAttribute("data-switch"), key).toBe("true");
      expect(box.getAttribute("role"), key).toBeNull();
    }
  });
});

describe("SettingsPanel — Tab colors", () => {
  it("renders no redundant swatch dot next to the colour inputs", () => {
    const panel = setup();
    expect(within(panel).queryByTestId("group-color-swatch-network")).toBeNull();
    expect(panel.querySelector('[data-testid^="group-color-swatch-"]')).toBeNull();
    // the native colour input stays
    expect((within(panel).getByLabelText("Network color") as HTMLInputElement).type).toBe("color");
  });
});
