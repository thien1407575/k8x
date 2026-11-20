/**
 * CS-26-4 acceptance - TabStrip preview / pin contract (design.md R-26-7,
 * ui-ux.md "Tab strip"). Additive to the frozen TabStrip.test.tsx. Planner-owned -
 * READ-ONLY for implementers.
 *
 * Planner decision (see tasks.md "Open questions (planner)"): the frozen
 * TabStrip.test.tsx pins the menu `[Move to..., Pin, Close, Close all]` when
 * `onDuplicate` is NOT passed. So the new order and the disabled P2-4 entry
 * apply only when `onDuplicate` IS passed; without it the menu is unchanged.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import TabStrip, { type TabStripProps } from "./TabStrip";
import type { Activity } from "../../lib/shell/activity";

function act(id: string, over: Partial<Activity> = {}): Activity {
  return {
    id,
    kind: "workloads",
    clusterId: "kind-k8x-test",
    namespace: "default",
    target: "v1/pods",
    zone: "main",
    pinned: false,
    sessionId: null,
    ...over,
  };
}

// a-1 pinned, a-2 preview (unpinned eligible), a-3 logs session (never preview), a-4 yaml (never preview)
const TABS: Activity[] = [
  act("a-1", { namespace: "checkout", pinned: true }),
  act("a-2"),
  act("a-3", { kind: "logs", target: "pod/api-1", sessionId: "s-1" }),
  act("a-4", { kind: "yaml", target: "pod/api-1" }),
];

function setup(over: Partial<TabStripProps> = {}) {
  const props: TabStripProps = {
    zone: "main",
    tabs: TABS,
    activeId: "a-2",
    windowClusterId: "kind-k8x-test",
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

const tabs = () => screen.getAllByRole("tab");
const pinToggle = (tab: HTMLElement) => within(tab.parentElement as HTMLElement).getByTestId("tab-pin-toggle");
const menuLabels = () => within(screen.getByRole("menu")).getAllByRole("menuitem").map((m) => m.textContent);
const openMenu = (title: string) => fireEvent.click(screen.getByRole("button", { name: `Tab actions for ${title}` }));

describe("TabStrip - roles and state labels", () => {
  it("keeps tablist / tab / aria-selected for main and right strips", () => {
    setup();
    expect(screen.getByRole("tablist", { name: "Main area tabs" })).toBeTruthy();
    expect(tabs().map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "true", "false", "false"]);
  });

  it("right strip: same roles, labelled by the right zone", () => {
    setup({ zone: "right", tabs: [act("a-1", { kind: "inspector", zone: "right", target: "pod/a" })], activeId: "a-1" });
    expect(screen.getByRole("tablist", { name: "Right sidebar tabs" })).toBeTruthy();
    expect(tabs()[0].getAttribute("aria-selected")).toBe("true");
    expect(tabs()[0].getAttribute("data-preview")).toBe("true");
  });

  it("aria-label appends (preview) / (pinned); other tabs keep the plain title", () => {
    setup();
    const [pinned, preview, logs, yaml] = tabs();
    expect(pinned.getAttribute("aria-label")).toBe("Pods · checkout (pinned)");
    expect(preview.getAttribute("aria-label")).toBe("Pods · default (preview)");
    expect([null, "Logs · pod/api-1"]).toContain(logs.getAttribute("aria-label"));
    expect([null, "YAML · pod/api-1"]).toContain(yaml.getAttribute("aria-label"));
  });

  it("data-preview only on eligible unpinned tabs; data-pinned only on pinned tabs", () => {
    setup();
    expect(tabs().map((t) => t.getAttribute("data-preview"))).toEqual([null, "true", null, null]);
    expect(tabs().map((t) => t.getAttribute("data-pinned"))).toEqual(["true", null, null, null]);
  });

  it("the name is italic only on the preview tab", () => {
    setup();
    const italic = tabs().map((t) => within(t).getByTestId("tab-name").className.split(/\s+/).includes("italic"));
    expect(italic).toEqual([false, true, false, false]);
  });

  it("keeps the tab-pinned marker on pinned tabs", () => {
    setup();
    expect(within(tabs()[0]).getByTestId("tab-pinned")).toBeTruthy();
    expect(within(tabs()[1]).queryByTestId("tab-pinned")).toBeNull();
  });
});

describe("TabStrip - pin toggle button", () => {
  it("each tab has a real button with aria-label and aria-pressed matching its state", () => {
    setup();
    const toggles = tabs().map(pinToggle);
    expect(toggles.map((b) => b.tagName)).toEqual(["BUTTON", "BUTTON", "BUTTON", "BUTTON"]);
    expect(toggles.map((b) => b.getAttribute("aria-label"))).toEqual(["Unpin tab", "Pin tab", "Pin tab", "Pin tab"]);
    expect(toggles.map((b) => b.getAttribute("aria-pressed"))).toEqual(["true", "false", "false", "false"]);
    // a sibling of the tab button, never nested inside it (no button in button)
    for (const [i, toggle] of toggles.entries()) expect(tabs()[i].contains(toggle)).toBe(false);
  });

  it("clicking it calls onTogglePin(id) and does not focus the tab", () => {
    const p = setup();
    fireEvent.click(pinToggle(tabs()[1]));
    expect(p.onTogglePin).toHaveBeenCalledWith("a-2");
    expect(p.onFocus).not.toHaveBeenCalled();
    fireEvent.click(pinToggle(tabs()[0]));
    expect(p.onTogglePin).toHaveBeenLastCalledWith("a-1");
  });

  it("is in the roving tabindex group (one tab stop for the strip)", () => {
    setup();
    expect(tabs().map(pinToggle).map((b) => b.tabIndex)).toEqual([-1, 0, -1, -1]);
  });
});

describe("TabStrip - context menu with onDuplicate", () => {
  // evolved by cs-31 (planner edit, IA-31-3-a): the disabled "Open in new window - P2-4" placeholder became the "Pop out" item.
  it("lists Pin, Duplicate, Move to..., Close, Close all, then the disabled Pop out entry", () => {
    setup({ onDuplicate: vi.fn() });
    openMenu("Pods · default");
    expect(menuLabels()).toEqual([
      "Pin",
      "Duplicate",
      "Move to Bottom panel",
      "Move to Right sidebar",
      "Close",
      "Close all",
      "Pop out",
    ]);
  });

  it("shows Unpin for a pinned tab", () => {
    setup({ onDuplicate: vi.fn() });
    openMenu("Pods · checkout");
    expect(menuLabels().slice(0, 2)).toEqual(["Unpin", "Duplicate"]);
  });

  it("Duplicate calls onDuplicate(id) and closes the menu", () => {
    const onDuplicate = vi.fn();
    setup({ onDuplicate });
    openMenu("Pods · default");
    fireEvent.click(screen.getByRole("menuitem", { name: "Duplicate" }));
    expect(onDuplicate).toHaveBeenCalledWith("a-2");
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("the Pop out item is aria-disabled and does nothing without onPopOut", () => {
    const p = setup({ onDuplicate: vi.fn() });
    openMenu("Pods · default");
    const item = screen.getByRole("menuitem", { name: "Pop out" });
    expect(item.getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(item);
    for (const fn of [p.onFocus, p.onClose, p.onCloseAll, p.onMoveTo, p.onTogglePin, p.onDuplicate]) {
      expect(fn).not.toHaveBeenCalled();
    }
  });

  it("opens with focus on the first item; Esc closes and returns focus to the tab", () => {
    setup({ onDuplicate: vi.fn() });
    openMenu("Pods · default");
    const first = within(screen.getByRole("menu")).getAllByRole("menuitem")[0];
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(tabs()[1]);
  });
});

describe("TabStrip - without onDuplicate (frozen callers)", () => {
  it("omits Duplicate and the P2-4 entry; the menu stays as before", () => {
    setup({ tabs: [act("a-1"), act("a-2", { namespace: "other" })], activeId: "a-1" });
    openMenu("Pods · default");
    const labels = menuLabels();
    expect(labels).not.toContain("Duplicate");
    expect(labels).toEqual(["Move to Bottom panel", "Move to Right sidebar", "Pin", "Close", "Close all"]);
  });
});
