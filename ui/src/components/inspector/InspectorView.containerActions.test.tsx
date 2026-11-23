/**
 * CS-34-6 [red] — per-container Logs / Shell on the Pod inspector container
 * cards (openspec/changes/cs-34-inspector-ux/design.md §34-6, ui-ux §4).
 * Fixture: api (main, waiting), istio-proxy (main, running), migrate (init, terminated).
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { Activity } from "../../lib/shell/activity";
import type { PodDescribe } from "../../lib/api";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const FIXTURE = MOCK_POD_DESCRIBE[NAME];

const activity: Activity = {
  id: "a-34",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};

const REASON = "Container is not running";

async function renderWith(
  props: { onContainerLogs?: (c: string) => void; onContainerShell?: (c: string) => void },
  d: PodDescribe = structuredClone(FIXTURE),
) {
  const load = vi.fn<LoadDescribe>(async () => d);
  render(<InspectorView activity={activity} loadDescribe={load} {...props} />);
  await screen.findByTestId("inspector-status");
}

describe("InspectorView — per-container Logs", () => {
  it("offers Logs on every container card, including init, with the container name", async () => {
    const onContainerLogs = vi.fn();
    await renderWith({ onContainerLogs });
    for (const name of ["api", "istio-proxy", "migrate"]) {
      const card = screen.getByTestId(`inspector-container-${name}`);
      const btn = within(card).getByTestId(`inspector-container-logs-${name}`);
      expect(btn.getAttribute("aria-disabled")).not.toBe("true");
      fireEvent.click(btn);
      expect(onContainerLogs).toHaveBeenLastCalledWith(name);
    }
    expect(onContainerLogs).toHaveBeenCalledTimes(3);
  });

  it("renders no per-container buttons when the callbacks are absent", async () => {
    await renderWith({});
    expect(screen.queryByTestId("inspector-container-logs-api")).toBeNull();
    expect(screen.queryByTestId("inspector-container-shell-istio-proxy")).toBeNull();
  });
});

describe("InspectorView — per-container Shell", () => {
  it("opens a shell only in a running main container", async () => {
    const onContainerShell = vi.fn();
    await renderWith({ onContainerShell });
    const btn = screen.getByTestId("inspector-container-shell-istio-proxy");
    expect(btn.getAttribute("aria-disabled")).not.toBe("true");
    fireEvent.click(btn);
    expect(onContainerShell).toHaveBeenCalledTimes(1);
    expect(onContainerShell).toHaveBeenCalledWith("istio-proxy");
  });

  it.each([
    ["api", "main container that is waiting"],
    ["migrate", "init container"],
  ])("disables Shell on %s (%s) with the visible reason", async (name) => {
    const onContainerShell = vi.fn();
    await renderWith({ onContainerShell });
    const card = screen.getByTestId(`inspector-container-${name}`);
    const btn = within(card).getByTestId(`inspector-container-shell-${name}`);
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    expect(within(card).getByText(REASON)).toBeTruthy();
    fireEvent.click(btn);
    expect(onContainerShell).not.toHaveBeenCalled();
  });

  it("gives an ephemeral container Logs but no Shell", async () => {
    const d = structuredClone(FIXTURE);
    const running = d.containers.find((c) => c.name === "istio-proxy");
    if (running === undefined) throw new Error("fixture changed");
    d.containers.push({ ...structuredClone(running), name: "debugger", kind: "ephemeral" });
    await renderWith({ onContainerLogs: vi.fn(), onContainerShell: vi.fn() }, d);
    expect(screen.getByTestId("inspector-container-logs-debugger")).toBeTruthy();
    expect(screen.queryByTestId("inspector-container-shell-debugger")).toBeNull();
  });
});
