/**
 * CS-26-2 acceptance - TabStrip two-line, kind-coloured title
 * (openspec/changes/cs-26-kind-colors/design.md section "TabStrip DOM").
 * Additive: the CS-18a contract in TabStrip.test.tsx still holds.
 * R-26-1: colour = sidebar group of the kind (7 colours); R-26-2: the small
 * line is the kind short name. Planner-owned - READ-ONLY for implementers.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import TabStrip from "./TabStrip";
import type { Activity } from "../../lib/shell/activity";
import { NEUTRAL_COLOR_VAR, kindMetaOfGvr } from "../../lib/nav/kindMeta";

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

const LONG = "a-very-long-deployment-name-that-must-be-truncated-by-css-not-by-javascript-0123456789";
const TABS: Activity[] = [
  act("a-1", { kind: "inspector", target: "obj/apps/v1/deployments@" + LONG }),
  act("a-2", { kind: "inspector", target: "obj/v1/services@checkout" }),
  act("a-3", { kind: "logs", target: "pod/api-1" }),
  act("a-4", { kind: "resources", target: "v1/secrets", namespace: "*" }),
];

function mount(tabsIn: Activity[], activeId: string) {
  render(
    <TabStrip
      zone="main"
      tabs={tabsIn}
      activeId={activeId}
      windowClusterId="kind-k8x-test"
      onFocus={vi.fn()}
      onClose={vi.fn()}
      onCloseAll={vi.fn()}
      onMoveTo={vi.fn()}
      onTogglePin={vi.fn()}
    />,
  );
  return screen.getAllByRole("tab");
}

describe("TabStrip - two-line kind-coloured title (CS-26)", () => {
  it("each tab shows a small kind line above a main name line", () => {
    const tabs = mount(TABS, "a-2");
    const kind = (i: number) => within(tabs[i]).getByTestId("tab-kind");
    const name = (i: number) => within(tabs[i]).getByTestId("tab-name");
    expect(kind(0).textContent).toBe("Deployments");
    expect(name(0).textContent).toBe(LONG); // full text; truncation is CSS (title/aria carry it too)
    expect(kind(1).textContent).toBe("Services");
    expect(name(1).textContent).toBe("checkout");
    expect(kind(2).textContent).toBe("Logs");
    expect(name(2).textContent).toBe("api-1");
    expect(kind(3).textContent).toBe("Secrets");
    expect(name(3).textContent).toBe("all namespaces");
    // DOM order: kind line first (above), name second.
    const order = Array.from(
      tabs[1].querySelectorAll('[data-testid="tab-kind"], [data-testid="tab-name"]'),
    ).map((n) => n.getAttribute("data-testid"));
    expect(order).toEqual(["tab-kind", "tab-name"]);
  });

  it("the tab carries its group colour token; a pod's logs tab is workloads; tools are neutral", () => {
    const tabs = mount(
      [...TABS, act("a-5", { kind: "terminal", target: "" }), act("a-6", { kind: "settings", target: "" })],
      "a-2",
    );
    const color = (i: number) => tabs[i].getAttribute("data-kind-color");
    expect(color(0)).toBe("--color-group-workloads");
    expect(color(0)).toBe(kindMetaOfGvr("apps/v1/deployments").colorVar);
    expect(color(1)).toBe("--color-group-network");
    expect(color(2)).toBe("--color-group-workloads");
    expect(color(3)).toBe("--color-group-config");
    expect(color(4)).toBe(NEUTRAL_COLOR_VAR);
    expect(color(5)).toBe(NEUTRAL_COLOR_VAR);
  });

  it("the colour is painted from the token (var(), never a literal colour)", () => {
    const tabs = mount(TABS, "a-2");
    const styled = [tabs[1], ...Array.from(tabs[1].querySelectorAll<HTMLElement>("[style]"))]
      .map((el) => el.getAttribute("style") ?? "")
      .join(" ");
    expect(styled).toContain("var(--color-group-network)");
    expect(styled).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(/);
  });

  it("the active tab is marked beside aria-selected (accent bar), inactive ones are not", () => {
    const tabs = mount(TABS, "a-2");
    expect(tabs.map((t) => t.getAttribute("data-active"))).toEqual([null, "true", null, null]);
  });

  it("keeps the single-line accessible name and tooltip (no colour-only meaning)", () => {
    const tabs = mount(TABS, "a-2");
    expect(tabs[1].getAttribute("title")).toBe("Inspector · obj/v1/services@checkout");
    expect(tabs[1].textContent).toContain("Inspector · obj/v1/services@checkout"); // sr-only full title
    expect(screen.getByRole("button", { name: "Close Inspector · obj/v1/services@checkout" })).toBeTruthy();
  });

  it("renders cluster data as text only", () => {
    const evil = 'obj/v1/configmaps@<img src=x onerror="alert(1)">';
    const tabs = mount([act("x", { kind: "inspector", target: evil })], "x");
    expect(document.querySelector("img")).toBeNull();
    expect(within(tabs[0]).getByTestId("tab-kind").textContent).toBe("ConfigMaps");
  });
});
