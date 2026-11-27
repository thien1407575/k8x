/**
 * CS-34-3 [red] — Settings › Inspector group (openspec/changes/cs-34-inspector-ux
 * ui-ux §8, design.md §34-3, spec "Inspector settings"). Planner-owned: READ-ONLY
 * for implementers.
 *
 * Pinned DOM (design leaves it open): `section[data-testid="settings-group-inspector"]`
 * with an `h3` "Inspector"; seven `SettingRow`s in §8 order (labels = `SETTING_LABELS`):
 * pod layout `<select>` (values `sections|tabs`), remember `checkbox` + a
 * "Reset remembered sections" button, width `<input type=number min=320 max=640 step=16>`,
 * then four checkboxes. The group sits after "Tab colors" and BEFORE "On cluster
 * switch" (frozen `SettingsPanel.focus.test.tsx`: that select stays the last control,
 * Tab order Theme → Table density → typed delete is unchanged, and a read-only panel
 * has Close as its only focusable element — so "Reset remembered sections" is
 * `disabled` while read-only).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import SettingsPanel from "./SettingsPanel";
import { defaultSnapshot, SETTING_LABELS, type SettingsSnapshot } from "../../lib/settings/settings";
import { sectionMemory } from "../../lib/inspect/sectionState";

const L = SETTING_LABELS;
const ORDER = [
  L["inspector.podLayout"],
  L["inspector.rememberCollapsed"],
  L["inspector.width"],
  L["inspector.serviceEndpoints"],
  L["inspector.sectionShortcuts"],
  L["inspector.podRawJson"],
  L["inspector.keepDeletedSnapshot"],
];
const RESET_SECTIONS = "Reset remembered sections";

beforeEach(() => sectionMemory.clear());
afterEach(() => sectionMemory.clear());

function setup(snapshot: SettingsSnapshot = defaultSnapshot()) {
  const onChange = vi.fn();
  const onReset = vi.fn();
  render(<SettingsPanel snapshot={snapshot} onChange={onChange} onReset={onReset} onClose={vi.fn()} error={null} />);
  const panel = screen.getByTestId("settings-panel");
  return { onChange, onReset, panel, group: within(panel).getByTestId("settings-group-inspector") };
}

const withValues = (values: Partial<SettingsSnapshot["values"]>, modified: SettingsSnapshot["modified"] = []): SettingsSnapshot => {
  const base = defaultSnapshot();
  return { ...base, values: { ...base.values, ...values }, modified };
};

describe("SettingsPanel — Inspector group (CS-34-3)", () => {
  it("renders an Inspector group with seven rows in ui-ux §8 order", () => {
    const { group } = setup();
    expect(within(group).getByRole("heading", { level: 3, name: "Inspector" })).toBeTruthy();
    expect([...group.querySelectorAll("label")].map((l) => l.textContent)).toEqual(ORDER);
  });

  it("sits after Tab colors and before On cluster switch", () => {
    const { panel, group } = setup();
    const colors = within(panel).getByTestId("settings-group-colors");
    const cluster = within(panel).getByLabelText("On cluster switch");
    expect(colors.compareDocumentPosition(group) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(group.compareDocumentPosition(cluster) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const selects = [...panel.querySelectorAll("select")];
    expect(selects[selects.length - 1]).toBe(cluster);
  });

  it("shows the defaults: Sections layout, remember on, 400, endpoints on, shortcuts off, raw JSON off, keep snapshot on", () => {
    const { group } = setup();
    const layout = within(group).getByLabelText(L["inspector.podLayout"]) as HTMLSelectElement;
    expect(layout.value).toBe("sections");
    expect([...layout.options].map((o) => o.value)).toEqual(["sections", "tabs"]);
    const width = within(group).getByLabelText(L["inspector.width"]) as HTMLInputElement;
    expect(width.type).toBe("number");
    expect([width.min, width.max, width.step, width.value]).toEqual(["320", "640", "16", "400"]);
    const flags: [string, boolean][] = [
      [L["inspector.rememberCollapsed"], true],
      [L["inspector.serviceEndpoints"], true],
      [L["inspector.sectionShortcuts"], false],
      [L["inspector.podRawJson"], false],
      [L["inspector.keepDeletedSnapshot"], true],
    ];
    for (const [label, on] of flags) {
      const box = within(group).getByLabelText(label) as HTMLInputElement;
      expect([label, box.type, box.checked]).toEqual([label, "checkbox", on]);
    }
  });

  it("reflects saved values", () => {
    const { group } = setup(
      withValues({ inspectorPodLayout: "tabs", inspectorWidth: 560, inspectorSectionShortcuts: true, inspectorKeepDeletedSnapshot: false }),
    );
    expect((within(group).getByLabelText(L["inspector.podLayout"]) as HTMLSelectElement).value).toBe("tabs");
    expect((within(group).getByLabelText(L["inspector.width"]) as HTMLInputElement).value).toBe("560");
    expect((within(group).getByLabelText(L["inspector.sectionShortcuts"]) as HTMLInputElement).checked).toBe(true);
    expect((within(group).getByLabelText(L["inspector.keepDeletedSnapshot"]) as HTMLInputElement).checked).toBe(false);
  });

  it("each control sends a one-key patch", () => {
    const { group, onChange } = setup();
    fireEvent.change(within(group).getByLabelText(L["inspector.podLayout"]), { target: { value: "tabs" } });
    fireEvent.click(within(group).getByLabelText(L["inspector.rememberCollapsed"]));
    fireEvent.click(within(group).getByLabelText(L["inspector.serviceEndpoints"]));
    fireEvent.click(within(group).getByLabelText(L["inspector.sectionShortcuts"]));
    fireEvent.click(within(group).getByLabelText(L["inspector.podRawJson"]));
    fireEvent.click(within(group).getByLabelText(L["inspector.keepDeletedSnapshot"]));
    expect(onChange.mock.calls).toEqual([
      [{ inspectorPodLayout: "tabs" }],
      [{ inspectorRememberCollapsed: false }],
      [{ inspectorServiceEndpoints: false }],
      [{ inspectorSectionShortcuts: true }],
      [{ inspectorPodRawJson: true }],
      [{ inspectorKeepDeletedSnapshot: false }],
    ]);
  });

  it("a modified key shows Reset that resets only its own key", () => {
    const { group, onReset } = setup(withValues({ inspectorWidth: 480 }, ["inspector.width"]));
    fireEvent.click(within(group).getByRole("button", { name: `Reset ${L["inspector.width"]} to default` }));
    expect(onReset.mock.calls).toEqual([[["inspector.width"]]]);
  });
});

describe("SettingsPanel — Inspector width input (CS-34-3)", () => {
  const widthInput = (group: HTMLElement) => within(group).getByLabelText(L["inspector.width"]) as HTMLInputElement;

  it("typing alone never writes; Enter writes the clamped integer once", () => {
    const { group, onChange } = setup();
    const input = widthInput(group);
    fireEvent.change(input, { target: { value: "480" } });
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onChange.mock.calls).toEqual([[{ inspectorWidth: 480 }]]);
  });

  it("blur writes the clamped value (700 → 640, 100 → 320, 500.4 → 500)", () => {
    for (const [typed, written] of [
      ["700", 640],
      ["100", 320],
      ["500.4", 500],
    ] as const) {
      const { group, onChange } = setup();
      const input = widthInput(group);
      fireEvent.change(input, { target: { value: typed } });
      fireEvent.blur(input);
      expect([typed, onChange.mock.calls]).toEqual([typed, [[{ inspectorWidth: written }]]]);
      cleanup();
    }
  });

  it("blur without an edit writes nothing", () => {
    const { group, onChange } = setup();
    const input = widthInput(group);
    input.focus();
    fireEvent.blur(input);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("SettingsPanel — Reset remembered sections (CS-34-3)", () => {
  it("clears the section memory and sends no settings patch", () => {
    sectionMemory.set("pod", "events", false);
    sectionMemory.set("services", "json", true);
    const { group, onChange, onReset } = setup();
    fireEvent.click(within(group).getByRole("button", { name: RESET_SECTIONS }));
    expect(sectionMemory.get("pod", "events")).toBeUndefined();
    expect(sectionMemory.get("services", "json")).toBeUndefined();
    expect(onChange).not.toHaveBeenCalled();
    expect(onReset).not.toHaveBeenCalled();
  });

  it("is disabled while settings are read-only (with every other Inspector control)", () => {
    const { group } = setup({ ...defaultSnapshot(), writable: false });
    expect((within(group).getByRole("button", { name: RESET_SECTIONS }) as HTMLButtonElement).disabled).toBe(true);
    for (const label of ORDER) {
      expect((within(group).getByLabelText(label) as HTMLInputElement | HTMLSelectElement).disabled).toBe(true);
    }
  });
});
