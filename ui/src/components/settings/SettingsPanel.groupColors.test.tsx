/**
 * CS-26-3 acceptance - Settings panel "Tab colors" section (R-26-4).
 * openspec/changes/cs-26-kind-colors/design.md "Settings DOM". Additive to
 * SettingsPanel.test.tsx. Planner-owned - READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import SettingsPanel from "./SettingsPanel";
import { DEFAULT_SETTINGS, defaultSnapshot, type GroupColors, type SettingsSnapshot } from "../../lib/settings/settings";
import { NAV_GROUP_IDS, NAV_GROUP_LABELS } from "../../lib/nav/tree";

// PRINCIPLES C1 lint bans hex string literals; test colours are built here.
const hex = (digits: string): string => `#${digits}`;

function snap(colors: GroupColors = {}, over: Partial<SettingsSnapshot> = {}): SettingsSnapshot {
  return {
    ...defaultSnapshot(),
    values: { ...DEFAULT_SETTINGS, workbenchGroupColors: colors },
    modified: Object.keys(colors).length > 0 ? ["workbench.groupColors"] : [],
    ...over,
  };
}

function setup(snapshot: SettingsSnapshot) {
  const onChange = vi.fn();
  const onReset = vi.fn();
  render(<SettingsPanel snapshot={snapshot} onChange={onChange} onReset={onReset} onClose={vi.fn()} error={null} />);
  const section = screen.getByTestId("settings-group-colors");
  const row = (id: string) => within(section).getByTestId(`group-color-row-${id}`);
  const input = (id: string) => within(row(id)).getByLabelText(`${NAV_GROUP_LABELS[id as keyof typeof NAV_GROUP_LABELS]} color`) as HTMLInputElement;
  return { onChange, onReset, section, row, input };
}

const html = () => document.documentElement;

afterEach(() => {
  html().removeAttribute("style");
});

describe("SettingsPanel - Tab colors (CS-26)", () => {
  it("one row per sidebar group, in sidebar order, with label, swatch and a native colour input", () => {
    const { section, row, input } = setup(snap());
    expect(within(section).getByRole("heading", { name: "Tab colors" })).toBeTruthy();
    const rows = Array.from(section.querySelectorAll('[data-testid^="group-color-row-"]')).map((r) =>
      r.getAttribute("data-testid"),
    );
    expect(rows).toEqual(NAV_GROUP_IDS.map((id) => `group-color-row-${id}`));
    for (const id of NAV_GROUP_IDS) {
      expect(row(id).textContent).toContain(NAV_GROUP_LABELS[id]);
      expect(input(id).type).toBe("color");
      const swatch = within(row(id)).getByTestId(`group-color-swatch-${id}`);
      expect(swatch.getAttribute("aria-hidden")).toBe("true");
      expect(swatch.getAttribute("style") ?? "").toContain(`var(--color-group-${id})`);
    }
  });

  it("an override shows its value and a per-row reset; defaults have no reset", () => {
    const { row, input } = setup(snap({ network: hex("aabbcc") }));
    expect(input("network").value).toBe(hex("aabbcc"));
    expect(within(row("network")).getByRole("button", { name: "Reset Network color to default" })).toBeTruthy();
    expect(within(row("workloads")).queryByRole("button", { name: /Reset Workloads color/ })).toBeNull();
  });

  it("dragging previews live (inline var only) and persists ONCE on commit, whole object", () => {
    const { onChange, input } = setup(snap({ workloads: hex("112233") }));
    for (const v of [hex("000010"), hex("000020"), hex("000030")]) fireEvent.input(input("network"), { target: { value: v } });
    expect(onChange).not.toHaveBeenCalled();
    expect(html().style.getPropertyValue("--color-group-network")).toBe(hex("000030"));
    fireEvent(input("network"), new Event("change", { bubbles: true }));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ workbenchGroupColors: { workloads: hex("112233"), network: hex("000030") } });
  });

  it("per-row reset sends the object without that group", () => {
    const { onChange, onReset, row } = setup(snap({ workloads: hex("112233"), network: hex("aabbcc") }));
    fireEvent.click(within(row("network")).getByRole("button", { name: "Reset Network color to default" }));
    expect(onChange).toHaveBeenCalledWith({ workbenchGroupColors: { workloads: hex("112233") } });
    expect(onReset).not.toHaveBeenCalled();
  });

  it("resetting the last override resets the key instead of writing {}", () => {
    const { onChange, onReset, row } = setup(snap({ network: hex("aabbcc") }));
    fireEvent.click(within(row("network")).getByRole("button", { name: "Reset Network color to default" }));
    expect(onReset).toHaveBeenCalledWith(["workbench.groupColors"]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("read-only store: every colour input and reset is disabled", () => {
    const { section } = setup(snap({ network: hex("aabbcc") }, { writable: false }));
    const controls = Array.from(section.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, button"));
    expect(controls.length).toBeGreaterThanOrEqual(8);
    for (const c of controls) expect(c.disabled, c.outerHTML).toBe(true);
  });

  it("an invalid override in the snapshot is never written to style or shown", () => {
    const bad = { network: "red;background:url(x)" } as unknown as GroupColors;
    const { input } = setup(snap(bad));
    fireEvent.input(input("workloads"), { target: { value: hex("000010") } });
    expect(html().getAttribute("style") ?? "").not.toContain("url(");
    expect(input("network").value).toMatch(/^#[0-9a-f]{6}$/);
  });
});
