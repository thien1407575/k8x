/**
 * cs-ui-q4 q4-7 [red] — defect 6 on the Pod inspector (text contract).
 * - a container shows `Ready` / `Not ready`, never `Ready true` / `Ready false`;
 * - the Created value is relative ("3d ago") with the RFC 3339 instant only in `title`, never as raw visible text;
 * - the YAML tab names its section `YAML`, not `Raw JSON` (the body is the manifest, label change only).
 * Harness = InspectorView.refresh.test.tsx. Planner-owned, READ-ONLY for implementers.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import InspectorView, { type LoadDescribe } from "./InspectorView";
import type { LoadEvents } from "./InspectorEvents";
import type { LoadUsage } from "./InspectorUsage";
import type { LoadPodSpec } from "./InspectorPodSpec";
import type { Activity } from "../../lib/shell/activity";
import { MOCK_POD_DESCRIBE } from "../../lib/mock-data";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const NAME = "checkout-api-7d9f8b6c4-x2k9p";
const activity: Activity = {
  id: "a-q4",
  kind: "inspector",
  clusterId: "prod-eu-west",
  namespace: "checkout",
  target: `pod/${NAME}`,
  zone: "right",
  pinned: false,
  sessionId: null,
};
const ISO = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

async function ready() {
  render(
    <InspectorView
      activity={activity}
      loadDescribe={vi.fn<LoadDescribe>(async () => structuredClone(MOCK_POD_DESCRIBE[NAME]))}
      loadEvents={vi.fn<LoadEvents>(async () => ({ events: [], truncated: false }))}
      loadUsage={vi.fn<LoadUsage>(() => new Promise(() => undefined))}
      loadPodSpec={vi.fn<LoadPodSpec>(() => new Promise(() => undefined))}
      copyName={vi.fn(async () => undefined)}
    />,
  );
  await screen.findByTestId("inspector-status");
}

describe("Pod inspector text (defect 6)", () => {
  it("a container reads Ready / Not ready, not `Ready true`", async () => {
    await ready();
    const containers = screen.getAllByTestId(/^inspector-container-/);
    expect(containers.length).toBeGreaterThan(0);
    for (const c of containers) {
      expect(c.textContent ?? "").not.toMatch(/Ready (true|false)/);
      expect(c.textContent ?? "").toMatch(/Ready|Not ready/);
    }
  });

  it("Created is relative with the instant only in the title", async () => {
    await ready();
    const label = screen.getAllByText("Created").find((e) => e.nextElementSibling !== null) as HTMLElement;
    const value = label.nextElementSibling as HTMLElement;
    expect(value.textContent ?? "").toMatch(/ago$/);
    expect(value.textContent ?? "").not.toMatch(ISO);
    expect(value.getAttribute("title") ?? "").toMatch(ISO);
  });

  // Two sources at base: the Created row and the running container's `Running since <instant>` line
  // (`stateText` in lib/inspect/inspect.ts is pinned by inspect.test.ts, so q4-7 formats it in InspectorView).
  it("no raw RFC 3339 instant is visible text anywhere in the Overview", async () => {
    await ready();
    const visible = Array.from(document.body.querySelectorAll("*"))
      .filter((e) => e.children.length === 0)
      .map((e) => e.textContent ?? "")
      .filter((t) => ISO.test(t));
    expect(visible).toEqual([]);
  });

  it("the YAML tab titles its section YAML, never Raw JSON", async () => {
    await ready();
    fireEvent.click(screen.getByRole("tab", { name: /YAML/ }));
    expect(screen.queryByText("Raw JSON")).toBeNull();
    expect(within(screen.getByRole("tabpanel")).getAllByText("YAML").length).toBeGreaterThan(0);
  });
});
