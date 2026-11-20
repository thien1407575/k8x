/**
 * CS-31 (31-3 component pass) acceptance — TabStrip layout items (ui-ux.md §1,
 * §5 "Disabled items stay visible with the reason as aria-describedby text";
 * feature.md B10-B13, B11 reason text). Additive to the frozen TabStrip.test.tsx
 * / TabStrip.pin.test.tsx (whose P2-4 label edit is IA-31-3-a). Planner-owned —
 * READ-ONLY for implementers.
 *
 * Contract (tasks.md OQ-22): every layout item is opt-in by prop, so frozen
 * callers keep their menu. Menu order after the existing entries:
 * `Pop out`, `Split right`, `Split down`, `Move to other group` (only with
 * `splitActive` + `onMoveToGroup`), `Re-dock` (only with `onRedock`).
 * `Pop out` is shown for `onPopOut` OR `onDuplicate`; without `onPopOut` it is
 * disabled. Disabled = `aria-disabled="true"` + `aria-describedby` -> visible
 * reason text, click does nothing, skipped by arrow navigation.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TabStrip, { type TabStripProps } from "./TabStrip";
import type { Activity } from "../../lib/shell/activity";

function act(id: string, over: Partial<Activity> = {}): Activity {
  return {
    id,
    kind: "workloads",
    clusterId: "prod-eu",
    namespace: "default",
    target: "v1/pods",
    zone: "main",
    pinned: false,
    sessionId: null,
    ...over,
  };
}

const TABS: Activity[] = [
  act("a-1"),
  act("a-2", { kind: "logs", target: "pod/api-1", sessionId: "s-1" }),
  act("a-3", { kind: "terminal", target: "pod/api-1" }),
  act("a-4", { kind: "yaml", target: "pod/api-1" }),
];

function setup(over: Partial<TabStripProps> = {}) {
  const props: TabStripProps = {
    zone: "main",
    tabs: TABS,
    activeId: "a-1",
    windowClusterId: "prod-eu",
    onFocus: vi.fn(),
    onClose: vi.fn(),
    onCloseAll: vi.fn(),
    onMoveTo: vi.fn(),
    onTogglePin: vi.fn(),
    ...over,
  };
  render(<TabStrip {...props} />);
  return props;
}

const labels = () => within(screen.getByRole("menu")).getAllByRole("menuitem").map((m) => m.textContent);
const open = (title: string) => fireEvent.click(screen.getByRole("button", { name: `Tab actions for ${title}` }));
const item = (name: string) => screen.getByRole("menuitem", { name });
const reasonOf = (el: HTMLElement): string | null => {
  const id = el.getAttribute("aria-describedby");
  return id === null ? null : (document.getElementById(id)?.textContent ?? null);
};

const ALL = () => ({
  onDuplicate: vi.fn(),
  onPopOut: vi.fn(),
  onSplit: vi.fn(),
  onMoveToGroup: vi.fn(),
  splitActive: true,
  onRedock: vi.fn(),
});

describe("TabStrip - layout menu items", () => {
  it("lists the layout items after the existing ones, in the pinned order", () => {
    setup(ALL());
    open("Pods · default");
    expect(labels()).toEqual([
      "Pin",
      "Duplicate",
      "Move to Bottom panel",
      "Move to Right sidebar",
      "Close",
      "Close all",
      "Pop out",
      "Split right",
      "Split down",
      "Move to other group",
      "Re-dock",
    ]);
  });

  it("without onDuplicate the frozen order stays and the layout items follow Close all", () => {
    setup({ onPopOut: vi.fn(), onSplit: vi.fn() });
    open("Pods · default");
    expect(labels()).toEqual([
      "Move to Bottom panel",
      "Move to Right sidebar",
      "Pin",
      "Close",
      "Close all",
      "Pop out",
      "Split right",
      "Split down",
    ]);
  });

  it("Move to other group needs a split AND a handler; Re-dock needs a handler", () => {
    setup({ onPopOut: vi.fn(), onSplit: vi.fn(), onMoveToGroup: vi.fn(), splitActive: false });
    open("Pods · default");
    expect(labels()).not.toContain("Move to other group");
    expect(labels()).not.toContain("Re-dock");
  });

  it("each item calls its handler with the tab id (and orientation) and closes the menu", () => {
    const p = ALL();
    setup(p);
    for (const [name, check] of [
      ["Pop out", () => expect(p.onPopOut).toHaveBeenCalledWith("a-1")],
      ["Split right", () => expect(p.onSplit).toHaveBeenLastCalledWith("a-1", "horizontal")],
      ["Split down", () => expect(p.onSplit).toHaveBeenLastCalledWith("a-1", "vertical")],
      ["Move to other group", () => expect(p.onMoveToGroup).toHaveBeenCalledWith("a-1")],
      ["Re-dock", () => expect(p.onRedock).toHaveBeenCalledWith("a-1")],
    ] as const) {
      open("Pods · default");
      fireEvent.click(item(name));
      check();
      expect(screen.queryByRole("menu")).toBeNull();
    }
  });

  it("Pop out is enabled for a data tab (no aria-disabled, no reason)", () => {
    setup(ALL());
    open("YAML · pod/api-1");
    expect(item("Pop out").getAttribute("aria-disabled")).not.toBe("true");
  });
});

describe("TabStrip - Pop out disabled reasons (B11, feature §6)", () => {
  it("a Logs or Terminal tab: disabled, with the static reason as describedby text; click does nothing", () => {
    const p = setup(ALL());
    for (const title of ["Logs · pod/api-1", "Terminal · pod/api-1"]) {
      open(title);
      const pop = item("Pop out");
      expect(pop.getAttribute("aria-disabled")).toBe("true");
      expect(reasonOf(pop)).toBe("Live sessions cannot move between windows yet.");
      fireEvent.click(pop);
      expect(p.onPopOut).not.toHaveBeenCalled();
      fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
    }
  });

  it("an unbound window: disabled with the connect-first reason", () => {
    const p = setup({ ...ALL(), windowClusterId: null });
    open("Pods · default");
    const pop = item("Pop out");
    expect(pop.getAttribute("aria-disabled")).toBe("true");
    expect(reasonOf(pop)).toBe("Connect to a cluster before popping out a tab.");
    fireEvent.click(pop);
    expect(p.onPopOut).not.toHaveBeenCalled();
  });

  it("with onDuplicate alone (no onPopOut) the item is present but disabled and inert", () => {
    const p = setup({ onDuplicate: vi.fn() });
    open("Pods · default");
    const pop = item("Pop out");
    expect(pop.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(pop);
    expect(p.onFocus).not.toHaveBeenCalled();
    expect(p.onClose).not.toHaveBeenCalled();
  });

  it("arrow navigation skips the disabled Pop out", () => {
    setup(ALL());
    open("Logs · pod/api-1");
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem");
    const enabled = items.filter((i) => i.getAttribute("aria-disabled") !== "true");
    expect(enabled.map((i) => i.textContent)).not.toContain("Pop out");
    items.at(-1)?.focus();
    fireEvent.keyDown(items.at(-1) as HTMLElement, { key: "ArrowDown" });
    expect(document.activeElement).toBe(enabled[0]);
  });
});
