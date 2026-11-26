/**
 * CS-51 (51-3) acceptance - terminal tabs in the strip: meaningful two-line
 * label, and a no-desktop icon + reason in the browser demo (mock mode).
 * Safe-cluster tabs already carry `tab-safe-lock` (guard). Planner-owned -
 * READ-ONLY for implementers.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import type { Activity } from "../../lib/shell/activity";

const mode = vi.hoisted(() => ({ mock: false }));

vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return { ...actual, isMockMode: () => mode.mock };
});

import TabStrip from "./TabStrip";

function term(id: string, over: Partial<Activity> = {}): Activity {
  return {
    id,
    kind: "terminal",
    clusterId: "kind-k8x-test",
    namespace: "checkout",
    target: "",
    zone: "bottom",
    pinned: false,
    sessionId: null,
    ...over,
  };
}

function mount(tabs: Activity[], safeCluster = false) {
  render(
    <TabStrip
      zone="bottom"
      tabs={tabs}
      activeId={tabs[0].id}
      windowClusterId="kind-k8x-test"
      onFocus={vi.fn()}
      onClose={vi.fn()}
      onCloseAll={vi.fn()}
      onMoveTo={vi.fn()}
      onTogglePin={vi.fn()}
      safeCluster={safeCluster}
    />,
  );
  return screen.getAllByRole("tab");
}

beforeEach(() => {
  mode.mock = false;
});

describe("terminal tab label", () => {
  it("shows `term` over the namespace, `<namespace> (2)` for a duplicate, never the bare `Terminal`/`2`", () => {
    const tabs = mount([term("t-1"), term("t-2", { target: "2" })]);
    expect(within(tabs[0]).getByTestId("tab-kind").textContent).toBe("Terminal"); // CS-44 integrity-ack: full tab kind name
    expect(within(tabs[0]).getByTestId("tab-name").textContent).toBe("checkout");
    expect(within(tabs[1]).getByTestId("tab-name").textContent).toBe("checkout (2)");
  });

  it("the single-line title (`title`, sr-only) is unchanged", () => {
    const tabs = mount([term("t-1"), term("t-2", { target: "2" })]);
    expect(tabs[0].getAttribute("title")).toBe("Terminal");
    expect(tabs[1].getAttribute("title")).toBe("Terminal · 2");
  });
});

describe("terminal tab state icon", () => {
  it("browser demo: a terminal tab shows a no-desktop icon and the reason", () => {
    mode.mock = true;
    const tabs = mount([term("t-1")]);
    const icon = within(tabs[0]).getByTestId("tab-nodesk");
    expect(icon.querySelector("svg[data-icon='no-desktop']")).not.toBeNull();
    expect(tabs[0].textContent).toContain("Needs the k8x desktop app");
  });

  it("browser demo: other tab kinds get no such icon", () => {
    mode.mock = true;
    const tabs = mount([term("l-1", { kind: "logs", target: "pod/api-1", zone: "main" })]);
    expect(within(tabs[0]).queryByTestId("tab-nodesk")).toBeNull();
  });

  it("desktop app: no no-desktop icon", () => {
    const tabs = mount([term("t-1")]);
    expect(within(tabs[0]).queryByTestId("tab-nodesk")).toBeNull();
  });

  it("guard: a safe-cluster window keeps the existing lock on the tab", () => {
    const tabs = mount([term("t-1")], true);
    expect(within(tabs[0]).getByTestId("tab-safe-lock")).toBeTruthy();
  });
});
