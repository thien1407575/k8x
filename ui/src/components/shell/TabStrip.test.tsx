/**
 * CS-18a acceptance tests — TabStrip component
 * (openspec/changes/cs-18a-shell-foundation/design.md §"TabStrip contract";
 * ui-shell §3 tab context menu, §10 a11y, UXR-1 context/stale labels).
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

const TABS: Activity[] = [
  act("a-1", { clusterId: "prod-eu-west", namespace: "checkout" }),
  act("a-2"),
  act("a-3", { kind: "logs", clusterId: "prod-eu-west", target: "pod/api-1" }),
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

describe("TabStrip", () => {
  it("renders a labelled tablist with one tab per activity and roving tabindex", () => {
    setup();
    const list = screen.getByRole("tablist", { name: "Main area tabs" });
    expect(list.getAttribute("data-testid")).toBe("tabstrip-main");
    expect(tabs()).toHaveLength(3);
    expect(tabs().map((t) => t.getAttribute("data-activity-id"))).toEqual(["a-1", "a-2", "a-3"]);
    expect(tabs()[1].getAttribute("aria-selected")).toBe("true");
    expect(tabs()[0].getAttribute("aria-selected")).toBe("false");
    expect(tabs().map((t) => t.tabIndex)).toEqual([-1, 0, -1]);
  });

  it("makes the first tab focusable when none is active", () => {
    setup({ activeId: null });
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1]);
  });

  it("shows the context label only for tabs of another cluster; stale only for data kinds", () => {
    setup();
    const [prodPods, kindPods, prodLogs] = tabs();
    expect(within(prodPods).getByTestId("tab-context").textContent).toBe("prod-eu-west");
    expect(within(prodPods).getByTestId("tab-stale")).toBeTruthy();
    expect(prodPods.getAttribute("data-stale")).toBe("true");
    expect(within(kindPods).queryByTestId("tab-context")).toBeNull();
    expect(within(kindPods).queryByTestId("tab-stale")).toBeNull();
    expect(within(prodLogs).getByTestId("tab-context").textContent).toBe("prod-eu-west");
    expect(within(prodLogs).queryByTestId("tab-stale")).toBeNull();
    expect(prodPods.textContent).toContain("Pods · checkout");
  });

  it("click focuses a tab; the close button closes it", () => {
    const p = setup();
    fireEvent.click(tabs()[0]);
    expect(p.onFocus).toHaveBeenCalledWith("a-1");
    fireEvent.click(screen.getByRole("button", { name: "Close Pods · checkout" }));
    expect(p.onClose).toHaveBeenCalledWith("a-1");
  });

  it("the actions menu offers Move to (other zones), Pin, Close, Close all — in order", () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Tab actions for Pods · default" }));
    const menu = screen.getByRole("menu");
    expect(menu.getAttribute("data-testid")).toBe("tab-menu");
    expect(within(menu).getAllByRole("menuitem").map((m) => m.textContent)).toEqual([
      "Move to Bottom panel",
      "Move to Right sidebar",
      "Pin",
      "Close",
      "Close all",
    ]);
  });

  it("menu items call back with the tab id / zone and close the menu", () => {
    const p = setup();
    fireEvent.click(screen.getByRole("button", { name: "Tab actions for Pods · default" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Move to Right sidebar" }));
    expect(p.onMoveTo).toHaveBeenCalledWith("a-2", "right");
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tab actions for Pods · default" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close all" }));
    expect(p.onCloseAll).toHaveBeenCalledWith("main");

    fireEvent.click(screen.getByRole("button", { name: "Tab actions for Pods · default" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Pin" }));
    expect(p.onTogglePin).toHaveBeenCalledWith("a-2");

    fireEvent.click(screen.getByRole("button", { name: "Tab actions for Pods · default" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Close" }));
    expect(p.onClose).toHaveBeenCalledWith("a-2");
  });

  it("a pinned tab shows the pin marker and offers Unpin", () => {
    setup({ tabs: [act("a-1", { pinned: true })], activeId: "a-1", zone: "bottom" });
    expect(within(tabs()[0]).getByTestId("tab-pinned")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Tab actions for Pods · default" }));
    const items = within(screen.getByRole("menu")).getAllByRole("menuitem").map((m) => m.textContent);
    expect(items).toEqual(["Move to Main area", "Move to Right sidebar", "Unpin", "Close", "Close all"]);
  });

  it("Shift+F10 / ContextMenu / right-click open the menu; Escape closes it and refocuses the tab", () => {
    setup();
    const tab = tabs()[1];
    tab.focus();
    fireEvent.keyDown(tab, { key: "F10", shiftKey: true });
    const first = within(screen.getByRole("menu")).getAllByRole("menuitem")[0];
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.activeElement).toBe(tab);

    fireEvent.keyDown(tab, { key: "ContextMenu" });
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.keyDown(within(screen.getByRole("menu")).getAllByRole("menuitem")[0], { key: "Escape" });

    const notPrevented = fireEvent.contextMenu(tabs()[0]);
    expect(notPrevented).toBe(false);
    expect(screen.getByRole("menu")).toBeTruthy();
  });

  it("arrow keys move focus between tabs (wrapping), Home/End jump; no activation", () => {
    const p = setup();
    const [t1, t2, t3] = tabs();
    t2.focus();
    fireEvent.keyDown(t2, { key: "ArrowRight" });
    expect(document.activeElement).toBe(t3);
    fireEvent.keyDown(t3, { key: "ArrowRight" });
    expect(document.activeElement).toBe(t1);
    fireEvent.keyDown(t1, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(t3);
    fireEvent.keyDown(t3, { key: "Home" });
    expect(document.activeElement).toBe(t1);
    fireEvent.keyDown(t1, { key: "End" });
    expect(document.activeElement).toBe(t3);
    expect(p.onFocus).not.toHaveBeenCalled();
  });

  it("renders hostile cluster names as text", () => {
    setup({
      tabs: [act("a-1", { clusterId: "<img src=x onerror=alert(1)>" })],
      activeId: "a-1",
    });
    expect(document.querySelector("img")).toBeNull();
    expect(within(tabs()[0]).getByTestId("tab-context").textContent).toBe("<img src=x onerror=alert(1)>");
  });
});
